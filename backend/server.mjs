import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createAuth } from './auth.mjs';
import { createOperations } from './operations.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { openDatabase } from '../database/connection.mjs';

const host = process.env.SOS_HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const hosted = Boolean(process.env.VERCEL);
const secure = hosted || process.env.SOS_SECURE_COOKIES === '1';
const loopback = ['localhost', '127.0.0.1', '::1'].includes(host);
if (!loopback && !secure) {
  throw new Error('Network access requires HTTPS and SOS_SECURE_COOKIES=1.');
}

const db = await openDatabase();
const auth = await createAuth(db, secure, loopback);
const operations = createOperations(db);
const requestTypes = new Set(['certificate', 'clearance', 'indigency', 'business-clearance', 'liquor', 'signboards', 'other']);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const categories = ['Crime', 'Accident', 'Fire', 'Flood', 'Medical', 'Other'];
const frontend = new URL('../frontend/', import.meta.url);
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
  ['/tokens.css', ['tokens.css', 'text/css']],
  ['/components.css', ['components.css', 'text/css']],
  ['/theme.js', ['theme.js', 'text/javascript']],
  ['/modules.mjs', ['modules.mjs', 'text/javascript']],
  ['/operations.js', ['operations.js', 'text/javascript']],
  ['/operations.css', ['operations.css', 'text/css']],
  ['/qrcode.mjs', ['qrcode.mjs', 'text/javascript']],
  ['/leaflet.js', ['leaflet.js', 'text/javascript']],
  ['/leaflet.css', ['leaflet.css', 'text/css']]
]);

for (const name of hosted ? [] : readdirSync(new URL('icons/', frontend))) {
  if (name.endsWith('.svg')) assets.set('/icons/' + name, ['icons/' + name, 'image/svg+xml']);
}

function requireRole(account, roles) {
  if (!account) throw Object.assign(new Error('Sign in to continue.'), { status: 401 });
  if (!roles.includes(account.role)) {
    throw Object.assign(new Error('Your account does not have access to this action.'), { status: 403 });
  }
}

async function body(req) {
  if (hosted && req.body != null) {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : req.body;
    if (Buffer.byteLength(typeof raw === 'string' ? raw : JSON.stringify(raw)) > 2_800_000) {
      throw Object.assign(new Error('Photo is too large.'), {status:413});
    }
    if (typeof raw !== 'string') return raw;
    try { return JSON.parse(raw); } catch {
      throw Object.assign(new Error('Invalid report data.'), {status:400});
    }
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 2_800_000) throw Object.assign(new Error('Photo is too large.'), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('Invalid report data.'), { status: 400 });
  }
}

function validLocation(location) {
  return location && Number.isFinite(location.latitude) && Math.abs(location.latitude) <= 90 &&
    Number.isFinite(location.longitude) && Math.abs(location.longitude) <= 180 &&
    Number.isFinite(location.accuracy) && location.accuracy >= 0;
}

export async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src-elem 'self' 'sha256-ZzewhgBFITQeUHvM5w6+OEK1cxiNvPd1ERZK8Kga1C8='; img-src 'self' blob: data: https://tile.openstreetmap.org; frame-ancestors 'none'; base-uri 'none'");
  const json = (status, value) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(value));
  };
  try {
    const url = new URL(req.url, 'http://localhost');
    if (hosted && url.pathname === '/api/handler' && url.searchParams.has('sos_route')) {
      url.pathname = '/api/' + url.searchParams.get('sos_route');
      url.searchParams.delete('sos_route');
    }
    const path = url.pathname;
    const asset = hosted ? null : assets.get(path);
    if (asset && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': asset[1] + '; charset=utf-8' });
      return res.end(readFileSync(new URL(asset[0], frontend)));
    }
    const site = req.headers['sec-fetch-site'];
    if (['POST', 'DELETE'].includes(req.method) && site && site !== 'same-origin') {
      return json(403, { error: 'Submit from the barangay portal.' });
    }
    const account = await auth.account(req);
    if (path.startsWith('/api/ops/')) {
      if (!['GET', 'POST', 'DELETE'].includes(req.method)) return json(405, { error: 'Method unavailable.' });
      const read = async () => {
        if (req.headers['content-type'] !== 'application/json') throw Object.assign(new Error('Expected JSON.'), { status: 415 });
        const payload = await body(req);
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw Object.assign(new Error('Expected a record.'), { status: 400 });
        return payload;
      };
      const value = await operations.handle({ account, method: req.method, path: path.slice('/api/ops'.length), params: url.searchParams, read });
      if (value?.binary) {
        res.writeHead(200, { 'Content-Type': value.mime });
        return res.end(value.binary);
      }
      if (value?.file) {
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="' + value.filename + '"' });
        return res.end(value.file);
      }
      return json(200, value);
    }
    if (path === '/api/session' && req.method === 'GET') return json(200, { account, demo: hosted });
    if (path === '/api/logout' && req.method === 'POST') {
      if (account) await operations.audit(account, 'accounts', 'sign out', account.username);
      await auth.logout(req, res);
      return json(200, { account: null });
    }
    if (req.method === 'POST' && ['/api/login', '/api/register', '/api/admin/accounts'].includes(path)) {
      if (path === '/api/admin/accounts') requireRole(account, ['admin']);
      if (req.headers['content-type'] !== 'application/json') return json(415, { error: 'Expected JSON.' });
      const data = await body(req);
      if (path === '/api/login') {
        const current = await auth.login(req, res, data);
        await operations.audit(current, 'accounts', 'sign in', current.username);
        return json(200, { account: current });
      }
      const publicRegistration = path === '/api/register';
      const role = publicRegistration ? 'user' : data?.role;
      const barangay = publicRegistration ? data?.barangay || 'local' : data?.barangay || account.barangay;
      if (!publicRegistration && barangay !== account.barangay && !operations.platform(account)) {
        return json(403, { error: 'You can only create accounts in your barangay.' });
      }
      if (typeof barangay !== 'string' || !(await operations.findBarangay.get(barangay))) return json(400, { error: 'Choose a valid barangay.' });
      const created = await auth.create(publicRegistration ? { username: data?.username, password: data?.password } : data, role, false, barangay);
      await operations.audit(publicRegistration ? created : { ...account, barangay }, 'accounts', 'create account', created.username, {}, { role, userType: created.userType });
      return json(201, { account: created });
    }
    if (path === '/api/reports' && req.method === 'POST') {
      requireRole(account, ['user']);
      if (req.headers['content-type'] !== 'application/json') return json(415, { error: 'Expected JSON.' });
      const { requestId, category, remarks, location, photo } = await body(req) || {};
      if (!categories.includes(category) || typeof remarks !== 'string' || remarks.length > 300) {
        return json(400, { error: 'Check the category and remarks.' });
      }
      if (!validLocation(location)) return json(400, { error: 'Capture your incident location to continue.' });
      const image = typeof photo === 'string' ? Buffer.from(photo, 'base64') : null;
      if (!image || image.length < 4 || image.length > 2_000_000 ||
          image[0] !== 255 || image[1] !== 216 || image.at(-2) !== 255 || image.at(-1) !== 217) {
        return json(400, { error: 'Attach a JPEG photo under 2 MB.' });
      }
      const id = requestId ?? randomUUID();
      if (typeof id !== 'string' || !uuid.test(id)) {
        return json(400, { error: 'Invalid report reference.' });
      }
      const inserted = (await db.prepare('INSERT INTO reports (id,category,remarks,latitude,longitude,accuracy,photo,received,barangay) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING').run(
        id, category, remarks.trim(), location.latitude, location.longitude,
        location.accuracy, image, new Date().toISOString(), account.barangay
      ));
      if (inserted.changes) await operations.audit(account, 'incidents', 'create', id, {}, { category, status: 'Received' });
      return json(201, { id });
    }
    if (path === '/api/service-requests' && req.method === 'POST') {
      requireRole(account, ['user']);
      if (req.headers['content-type'] !== 'application/json') return json(415, { error: 'Expected JSON.' });
      const { requestId, type, name, contact, details } = await body(req) || {};
      const fields = [[name, 100], [contact, 150], [details, 600]];
      if (!requestTypes.has(type) || fields.some(([value, limit]) =>
        typeof value !== 'string' || !value.trim() || value.length > limit)) {
        return json(400, { error: 'Choose a request type and complete all fields.' });
      }
      const id = requestId ?? randomUUID();
      if (typeof id !== 'string' || !uuid.test(id)) return json(400, { error: 'Invalid request reference.' });
      const inserted = (await db.prepare('INSERT INTO service_requests (id,type,name,contact,details,received,barangay,submitter) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
        .run(id, type, name.trim(), contact.trim(), details.trim(), new Date().toISOString(), account.barangay, account.username));
      if (inserted.changes) await operations.audit(account, 'requests', 'create', id, {}, { type, status: 'Pending' });
      return json(201, { id });
    }
    if (path.startsWith('/api/staff/')) {
      requireRole(account, ['staff', 'admin']);
      if (account.userType) return json(403, { error: 'Use the operations workspace for your assigned modules.' });
    }
    if (path === '/api/staff/service-requests' && req.method === 'GET') {
      return json(200, (await db.prepare('SELECT id,type,name,contact,details,received,reviewed FROM service_requests WHERE barangay=? ORDER BY received DESC').all(account.barangay)));
    }
    const service = path.match(/^\/api\/staff\/service-requests\/([a-f0-9-]{36})\/review$/);
    if (service && req.method === 'POST' &&
        (await db.prepare('UPDATE service_requests SET reviewed = 1 WHERE id = ? AND barangay=?').run(service[1], account.barangay)).changes) {
      return json(200, { reviewed: true });
    }
    if (path === '/api/staff/reports' && req.method === 'GET') {
      return json(200, (await db.prepare(`SELECT id, category, remarks, latitude, longitude,
        accuracy, CAST(photo IS NOT NULL AS INTEGER) AS "hasPhoto", received, reviewed
        FROM reports WHERE barangay=? ORDER BY received DESC`).all(account.barangay)));
    }
    const report = path.match(/^\/api\/staff\/reports\/([a-f0-9-]{36})\/(photo|review)$/);
    if (report?.[2] === 'photo' && req.method === 'GET') {
      const row = (await db.prepare('SELECT photo FROM reports WHERE id = ? AND barangay=?').get(report[1], account.barangay));
      if (row?.photo) {
        res.writeHead(200, { 'Content-Type': 'image/jpeg' });
        return res.end(row.photo);
      }
    }
    if (report?.[2] === 'review' && req.method === 'POST') {
      if ((await db.prepare('UPDATE reports SET reviewed = 1 WHERE id = ? AND barangay=?').run(report[1], account.barangay)).changes) {
        return json(200, { reviewed: true });
      }
    }
    json(404, { error: 'Page not found.' });
  } catch (error) {
    if (!error.status) console.error(error);
    json(error.status || 500, { error: error.status ? error.message : 'The server could not complete the request.' });
  }
}

export function start() {
  const server = createServer(handler);
  server.listen(port, host, () => {
  console.log('Barangay SOS running at http://' + host + ':' + server.address().port);
  if (auth.bootstrapPassword) console.log('First local admin login: admin / ' + auth.bootstrapPassword);
  });
}
