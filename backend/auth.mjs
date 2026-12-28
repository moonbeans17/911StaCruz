import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { roleGroups } from '../frontend/modules.mjs';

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
  if (!db.postgres) {
    const columns = db.prepare('PRAGMA table_info(accounts)').all().map(column => column.name);
    if (!columns.includes('barangay')) db.exec("ALTER TABLE accounts ADD COLUMN barangay TEXT NOT NULL DEFAULT 'local'");
    if (!columns.includes('user_type')) db.exec("ALTER TABLE accounts ADD COLUMN user_type TEXT NOT NULL DEFAULT ''");
  }
  const select = db.prepare('SELECT username, role, salt, hash, barangay, user_type AS "userType" FROM accounts WHERE username = ?');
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
    if (!(await insert.run(username, role, salt, hash, barangay, userType)).changes && !bootstrap) throw failure(409, 'That username is already in use.');
    return { username, role, barangay, userType };
  }

  let bootstrapPassword;
  if (!await db.prepare("SELECT 1 FROM accounts WHERE role = 'admin'").get()) {
    const configured = process.env.SOS_ADMIN_PASSWORD;
    if (db.postgres && !configured) throw new Error('Set SOS_ADMIN_PASSWORD before starting the hosted demo.');
    const password = configured || randomBytes(24).toString('base64url');
    await create({ username: 'admin', password }, 'admin', true);
    if (!configured) bootstrapPassword = password;
  }

  const cookieName = secure ? '__Host-sos_session' : 'sos_session';
  function token(req) {
    return req.headers.cookie?.match(new RegExp('(?:^|;\\s*)' + cookieName + '=([a-f0-9]{64})(?:;|$)'))?.[1];
  }

  const digest = id => createHash('sha256').update(id).digest('hex');
  async function account(req) {
    const id = token(req);
    if (!id) return null;
    if (db.postgres) {
      return await db.prepare(`SELECT a.username,a.role,a.barangay,a.user_type AS "userType"
        FROM sessions s JOIN accounts a ON a.username=s.username WHERE s.token_hash=? AND s.expires>?`)
        .get(digest(id), Date.now()) || null;
    }
    const session = sessions.get(id);
    if (!session || session.expires <= Date.now()) return null;
    return session.account;
  }

  function cookie(res, value, maxAge) {
    res.setHeader('Set-Cookie', `${cookieName}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
  }

  async function login(req, res, data) {
    const localRequest = loopback && !secure && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host || '');
    const { username, password } = credentials(data, localRequest);
    const row = await select.get(username);
    const hash = await limitedHash(password, row?.salt || dummySalt);
    if (!row || !timingSafeEqual(hash, row.hash)) throw failure(401, 'Username or password is incorrect.');
    const now = Date.now();
    const id = randomBytes(32).toString('hex');
    const current = { username, role: row.role, barangay: row.barangay, userType: row.userType };
    const expires = now + sessionSeconds * 1000;
    if (db.postgres) {
      const previous = token(req);
      await db.transaction(async () => {
        await db.prepare('DELETE FROM sessions WHERE expires<=? OR token_hash=?').run(now, previous ? digest(previous) : '');
        await db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(digest(id),username,expires);
      });
    } else {
      for (const [id, session] of sessions) {
        if (session.expires <= now || session.account.username === username) sessions.delete(id);
      }
      sessions.delete(token(req));
      sessions.set(id, { account: current, expires });
    }
    cookie(res, id, sessionSeconds);
    return current;
  }

  async function logout(req, res) {
    const id = token(req);
    if (db.postgres && id) await db.prepare('DELETE FROM sessions WHERE token_hash=?').run(digest(id));
    else sessions.delete(id);
    cookie(res, '', 0);
  }

  return { account, bootstrapPassword, create, login, logout };
}
