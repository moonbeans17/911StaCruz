import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { roleGroups } from './public/modules.mjs';

const derive = promisify(scrypt);
const sessionSeconds = 8 * 60 * 60;
const usernamePattern = /^[a-z0-9][a-z0-9._-]{2,39}$/;
const roles = ['admin', 'staff', 'user'];

export function passwordHash(password, salt) {
  return derive(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 });
}

function failure(status, message) {
  return Object.assign(new Error(message), { status });
}

function credentials(data, localAdmin = false) {
  const username = typeof data?.username === 'string' ? data.username.trim().toLowerCase() : '';
  const password = data?.password;
  const localPassword = localAdmin && username === 'admin' && password === 'admin';
  if (!usernamePattern.test(username) || typeof password !== 'string' || (!localPassword && password.length < 12) || password.length > 128) {
    throw failure(400, 'Use a username of 3–40 letters, numbers, dots, underscores or hyphens and a password of 12–128 characters.');
  }
  return { username, password };
}

export async function createAuth(db, secure, loopback = false) {
  db.exec(`CREATE TABLE IF NOT EXISTS accounts (
    username TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('admin', 'staff', 'user')),
    salt BLOB NOT NULL, hash BLOB NOT NULL
  )`);
  const columns = db.prepare('PRAGMA table_info(accounts)').all().map(column => column.name);
  if (!columns.includes('barangay')) db.exec("ALTER TABLE accounts ADD COLUMN barangay TEXT NOT NULL DEFAULT 'local'");
  if (!columns.includes('user_type')) db.exec("ALTER TABLE accounts ADD COLUMN user_type TEXT NOT NULL DEFAULT ''");
  const select = db.prepare('SELECT username, role, salt, hash, barangay, user_type AS userType FROM accounts WHERE username = ?');
  const insert = db.prepare('INSERT INTO accounts (username, role, salt, hash, barangay, user_type) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(username) DO NOTHING');
  const sessions = new Map();
  const dummySalt = randomBytes(16);
  let attempts = 0;
  let windowEnds = 0;
  let busy = false;

  // shortcut: one local server shares a bounded attempt budget, use gateway limits for a multi-instance deployment.
  async function limitedHash(password, salt) {
    const now = Date.now();
    if (now >= windowEnds) {
      attempts = 0;
      windowEnds = now + 60_000;
    }
    if (attempts >= 30 || busy) throw failure(429, 'Too many account attempts. Try again shortly.');
    attempts++;
    busy = true;
    try {
      return await passwordHash(password, salt);
    } finally {
      busy = false;
    }
  }

  async function create(data, role, bootstrap = false, barangay = 'local') {
    const { username, password } = credentials(data);
    if (!roles.includes(role)) throw failure(400, 'Choose a valid role.');
    const userType = data?.userType || '';
    if (userType && (role !== 'staff' || !Object.values(roleGroups).flat().includes(userType))) {
      throw failure(400, 'Choose a valid staff user type.');
    }
    const salt = randomBytes(16);
    const hash = await (bootstrap ? passwordHash(password, salt) : limitedHash(password, salt));
    if (!insert.run(username, role, salt, hash, barangay, userType).changes) throw failure(409, 'That username is already in use.');
    return { username, role, barangay, userType };
  }

  let bootstrapPassword;
  if (!db.prepare("SELECT 1 FROM accounts WHERE role = 'admin'").get()) {
    const configured = process.env.SOS_ADMIN_PASSWORD;
    const password = configured || randomBytes(24).toString('base64url');
    await create({ username: 'admin', password }, 'admin', true);
    if (!configured) bootstrapPassword = password;
  }

  const cookieName = secure ? '__Host-sos_session' : 'sos_session';
  function token(req) {
    return req.headers.cookie?.match(new RegExp('(?:^|;\\s*)' + cookieName + '=([a-f0-9]{64})(?:;|$)'))?.[1];
  }

  function account(req) {
    const session = sessions.get(token(req));
    if (!session || session.expires <= Date.now()) return null;
    return session.account;
  }

  function cookie(res, value, maxAge) {
    res.setHeader('Set-Cookie', `${cookieName}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
  }

  async function login(req, res, data) {
    const localRequest = loopback && !secure && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host || '');
    const { username, password } = credentials(data, localRequest);
    const row = select.get(username);
    const hash = await limitedHash(password, row?.salt || dummySalt);
    if (!row || !timingSafeEqual(hash, row.hash)) throw failure(401, 'Username or password is incorrect.');
    const now = Date.now();
    for (const [id, session] of sessions) {
      if (session.expires <= now || session.account.username === username) sessions.delete(id);
    }
    sessions.delete(token(req));
    const id = randomBytes(32).toString('hex');
    const current = { username, role: row.role, barangay: row.barangay, userType: row.userType };
    sessions.set(id, { account: current, expires: now + sessionSeconds * 1000 });
    cookie(res, id, sessionSeconds);
    return current;
  }

  function logout(req, res) {
    sessions.delete(token(req));
    cookie(res, '', 0);
  }

  return { account, bootstrapPassword, create, login, logout };
}


