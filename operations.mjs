import { randomUUID } from 'node:crypto';
import { actions, modules, roleGroups } from './public/modules.mjs';

const operational = Object.keys(modules).filter(key => !modules[key].special);
const administration = new Set(['accounts', 'audit', 'barangays']);
const staffModules = new Set([...operational.filter(key => !modules[key].health), 'dashboard', 'reports', 'incidents']);
const types = Object.values(roleGroups).flat();
const date = /^\d{4}-\d\d-\d\d$/;
const slug = /^[a-z0-9][a-z0-9-]{1,39}$/;
const reference = /^[A-F0-9-]{8,36}$/i;
const now = () => new Date().toISOString();

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function text(value, limit = 200, required = false) {
  if (typeof value !== 'string' || value.trim().length > limit || (required && !value.trim())) {
    fail(400, required ? 'Complete all required fields.' : 'Check the field lengths and values.');
  }
  return value.trim();
}

function hiddens(data) {
  const { photo, ...remaining } = data || {};
  return photo ? { ...remaining, photo: '(attached)' } : remaining;
}

function csv(rows) {
  return rows.map(row => row.map(value => {
    const string = String(value ?? '');
    const escaped = /^[\s]*[=+\-@]|^[\t\r\n]/.test(string) ? "'" + string : string;
    return '"' + escaped.replaceAll('"', '""') + '"';
  }).join(',')).join('\r\n');
}

const residentHealth = new Set(roleGroups['Health station']);
const safety = new Set(roleGroups['Public safety']);

export function createOperations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS barangays (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    INSERT OR IGNORE INTO barangays VALUES ('local', 'Barangay SOS');
    CREATE TABLE IF NOT EXISTS permissions (
      barangay TEXT NOT NULL, user_type TEXT NOT NULL, module TEXT NOT NULL,
      actions TEXT NOT NULL, PRIMARY KEY(barangay, user_type, module)
    );
    CREATE TABLE IF NOT EXISTS records (
      id TEXT PRIMARY KEY, barangay TEXT NOT NULL, module TEXT NOT NULL, title TEXT NOT NULL,
      contact TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, source TEXT NOT NULL,
      owner TEXT, data TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS records_list ON records(barangay, module, created DESC, id DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS resident_owner ON records(barangay, owner) WHERE module = 'residents' AND owner IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS patient_resident ON records(barangay, json_extract(data, '$.residentId')) WHERE module = 'patients';
    CREATE VIRTUAL TABLE IF NOT EXISTS record_search USING fts5(title, contact, id, content='records', content_rowid='rowid', tokenize='trigram');
    CREATE TRIGGER IF NOT EXISTS records_ai AFTER INSERT ON records BEGIN
      INSERT INTO record_search(rowid,title,contact,id) VALUES (new.rowid,new.title,new.contact,new.id);
    END;
    CREATE TRIGGER IF NOT EXISTS records_ad AFTER DELETE ON records BEGIN
      INSERT INTO record_search(record_search,rowid,title,contact,id) VALUES ('delete',old.rowid,old.title,old.contact,old.id);
    END;
    CREATE TRIGGER IF NOT EXISTS records_au AFTER UPDATE OF title,contact ON records BEGIN
      INSERT INTO record_search(record_search,rowid,title,contact,id) VALUES ('delete',old.rowid,old.title,old.contact,old.id);
      INSERT INTO record_search(rowid,title,contact,id) VALUES (new.rowid,new.title,new.contact,new.id);
    END;
    CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY, barangay TEXT NOT NULL, actor TEXT NOT NULL, module TEXT NOT NULL,
      action TEXT NOT NULL, record TEXT NOT NULL, changes TEXT NOT NULL, at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS activity_recent ON activity(barangay, id DESC);
    CREATE TABLE IF NOT EXISTS tanod_position (
      barangay TEXT NOT NULL, username TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL,
      battery INTEGER, updated TEXT NOT NULL, PRIMARY KEY(barangay, username)
    );
  `);
  for (const table of ['reports', 'service_requests']) {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some(column => column.name === 'barangay')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN barangay TEXT NOT NULL DEFAULT 'local'`);
    }
    db.exec(`CREATE INDEX IF NOT EXISTS ${table}_barangay ON ${table}(barangay,received DESC)`);
  }
  if (!db.prepare('PRAGMA table_info(service_requests)').all().some(column => column.name === 'submitter')) {
    db.exec("ALTER TABLE service_requests ADD COLUMN submitter TEXT NOT NULL DEFAULT ''");
  }
  const incidentColumns = db.prepare('PRAGMA table_info(reports)').all().map(column => column.name);
  if (!incidentColumns.includes('stage')) db.exec("ALTER TABLE reports ADD COLUMN stage TEXT NOT NULL DEFAULT 'Received'");
  if (!incidentColumns.includes('response')) db.exec("ALTER TABLE reports ADD COLUMN response TEXT NOT NULL DEFAULT '{}'");
  const requestSelect = `SELECT id, barangay, CASE type
    WHEN 'clearance' THEN 'clearances' WHEN 'indigency' THEN 'indigency' WHEN 'business-clearance' THEN 'business-clearance'
    WHEN 'liquor' THEN 'liquor' WHEN 'signboards' THEN 'signboards' ELSE 'requests' END,
    name, contact, 'Pending', 'Mobile', NULL,
    json_object('contact',contact,'purpose',details,'requestType',type,'residentId',
      (SELECT r.id FROM records r WHERE r.barangay=service_requests.barangay AND r.module='residents' AND r.owner=service_requests.submitter)),
    received,received FROM service_requests`;
  const firstImport = !db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='mirror_service_request'").get();
  if (firstImport) db.exec(`INSERT OR IGNORE INTO records ${requestSelect}`);
  db.exec(`
    DROP TRIGGER IF EXISTS mirror_service_request;
    CREATE TRIGGER mirror_service_request AFTER INSERT ON service_requests BEGIN
      INSERT OR IGNORE INTO records ${requestSelect} WHERE id = new.id;
    END;`);

  const fetchRecord = db.prepare('SELECT * FROM records WHERE barangay = ? AND module = ? AND id = ?');
  const put = db.prepare(`INSERT INTO records (id,barangay,module,title,contact,status,source,owner,data,created,updated)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  const log = db.prepare('INSERT INTO activity(barangay,actor,module,action,record,changes,at) VALUES (?,?,?,?,?,?,?)');
  const preference = db.prepare('SELECT actions FROM permissions WHERE barangay = ? AND user_type = ? AND module = ?');
  const findBarangay = db.prepare('SELECT * FROM barangays WHERE id = ?');

  function audit(account, module, action, id = '', before = {}, after = {}) {
    const changes = Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
      .map(key => [key, { before: before[key] ?? null, after: after[key] ?? null }]));
    log.run(account.barangay, account.username, module, action, id, JSON.stringify(changes), now());
  }

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const platform = account => account?.username === 'admin' && account.role === 'admin' && account.barangay === 'local';
  function allowed(account, key, action) {
    if (!account || !Object.hasOwn(modules, key)) return false;
    if (key === 'barangays') return platform(account);
    if (administration.has(key)) return account.role === 'admin';
    if (modules[key].health && !residentHealth.has(account.userType)) return false;
    if (account.role === 'admin') return true;
    if (account.role !== 'staff') return false;
    if (!account.userType) return staffModules.has(key) && action !== 'delete';
    const configured = preference.get(account.barangay, account.userType, key);
    if (configured) return JSON.parse(configured.actions).includes(action);
    if (residentHealth.has(account.userType)) return modules[key].health && action !== 'delete';
    if (safety.has(account.userType)) {
      return key === 'incidents' && ['view', 'edit'].includes(action) ||
        key === 'tracking' && (action === 'view' || (action === 'create' && account.userType === 'Tanod'));
    }
    if (account.userType === 'Kiosk') return staffModules.has(key) && ['view', 'create'].includes(action) && key !== 'incidents';
    if (['Punong Barangay', 'Kagawad', 'SK Chairman', 'Secretary', 'Treasurer', 'Committee'].includes(account.userType)) {
      return staffModules.has(key) && action === 'view';
    }
    return staffModules.has(key) && action !== 'delete';
  }

  function check(account, key, action) {
    if (!account) fail(401, 'Sign in to continue.');
    if (!allowed(account, key, action)) fail(403, 'Your user type does not allow this action.');
  }

  function parse(row) {
    return { ...row, data: JSON.parse(row.data) };
  }

  function related(barangay, module, id) {
    if (!reference.test(id)) fail(400, 'Enter a valid linked record number.');
    const row = fetchRecord.get(barangay, module, id.toUpperCase()) || fetchRecord.get(barangay, module, id.toLowerCase());
    if (!row) fail(400, 'The linked record was not found in this barangay.');
    return row;
  }

  function readFields(key, data, barangay) {
    const config = modules[key];
    const clean = {};
    for (const field of config.fields || []) {
      const value = data?.[field.key];
      if (value == null || value === '') continue;
      if (field.type === 'multi') {
        if (!Array.isArray(value) || value.some(item => !field.options.includes(item))) fail(400, 'Choose valid sectors.');
        clean[field.key] = [...new Set(value)];
      } else if (field.type === 'photo') {
        if (typeof value !== 'string' || value.length > 850000 || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(value)) {
          fail(400, 'Use a JPEG photo under 600 KB.');
        }
        clean[field.key] = value;
      } else {
        const item = text(value, field.type === 'long' ? 3000 : 200);
        if (field.options && !field.options.includes(item)) fail(400, 'Choose a valid field option.');
        if (field.type === 'date' && !date.test(item)) fail(400, 'Enter a valid date.');
        if (field.type === 'datetime-local' && !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(item)) fail(400, 'Enter a valid schedule.');
        if (field.type === 'number' && (!/^\d{1,8}$/.test(item))) fail(400, 'Enter a nonnegative whole number.');
        const linked = { resident: 'residents', business: 'businesses', blotter: 'blotters' }[field.type];
        clean[field.key] = linked ? related(barangay, linked, item).id : item;
      }
    }
    if (config.linked && !clean.residentId) fail(400, 'Enter a resident number.');
    if (key === 'settlements' && !clean.blotter) fail(400, 'Enter the original blotter number.');
    if (['events', 'health-events'].includes(key) && !clean.date) fail(400, 'Enter an event schedule.');
    return clean;
  }

  function transition(config, before, after) {
    if (!config.statuses) return 'Active';
    if (!after || after === before) return before;
    const next = config.statuses.indexOf(after);
    const previous = config.statuses.indexOf(before);
    const alternatives = config.statuses.includes('Referred') && (before === 'Filed' && !config.statuses.includes('Mediation') ||
      ['Mediation', 'Unsettled'].includes(before)) && ['Settled', 'Unsettled', 'Referred'].includes(after);
    if (next < 0 || (next !== previous + 1 && !alternatives)) fail(400, 'Choose the next valid status.');
    return after;
  }

  function save(account, key, body, row = null, self = false) {
    const config = modules[key];
    const previous = row && parse(row);
    const data = readFields(key, body.data, account.barangay);
    if (previous?.data.requestType) data.requestType = previous.data.requestType;
    const title = text(body.title, 150, true);
    let owner = row?.owner || (self ? account.username : null);
    if (key === 'residents' && !self && body.portalUsername) {
      const username = text(body.portalUsername, 40, true).toLowerCase();
      const member = db.prepare("SELECT 1 FROM accounts WHERE username=? AND barangay=? AND role='user'").get(username, account.barangay);
      if (!member) fail(400, 'The resident account was not found in this barangay.');
      if (owner && owner !== username) fail(409, 'This record is already linked to a resident account.');
      const existing = db.prepare("SELECT id FROM records WHERE barangay=? AND module='residents' AND owner=?").get(account.barangay, username);
      if (existing && existing.id !== row?.id) fail(409, 'That account already has a resident profile.');
      owner = username;
    }
    const created = now();
    const id = row?.id || randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase();
    const status = row ? self && row.status === 'Verified' ? 'Unverified' :
      transition(config, row.status, self ? row.status : body.status) : config.statuses?.[0] || 'Active';
    if (config.statuses?.includes('Released') && ['Approved', 'Released'].includes(status)) {
      if (!data.residentId || related(account.barangay, 'residents', data.residentId).status !== 'Verified') {
        fail(400, 'Link a verified resident before approving or releasing this request.');
      }
    }
    if (key === 'patients') {
      const duplicate = db.prepare("SELECT id FROM records WHERE barangay=? AND module='patients' AND json_extract(data,'$.residentId')=? AND id<>?")
        .get(account.barangay, data.residentId, id);
      if (duplicate) fail(409, 'This resident already has a patient record.');
    }
    if (data.digitalId && status !== 'Verified') delete data.digitalId;
    if (previous?.status === 'Verified' && key === 'residents' && previous.data.digitalId && status === 'Verified') {
      data.digitalId = previous.data.digitalId;
    }
    return transaction(() => {
      if (row) {
        db.prepare('UPDATE records SET title=?,contact=?,status=?,data=?,updated=?,owner=? WHERE id=? AND barangay=? AND module=?')
          .run(title, data.contact || '', status, JSON.stringify(data), created, owner, id, account.barangay, key);
      } else {
        put.run(id, account.barangay, key, title, data.contact || '', status, self ? 'Mobile' : 'Onsite',
          owner, JSON.stringify(data), created, created);
      }
      audit(account, key, row ? 'edit' : 'create', id,
        previous ? { title: previous.title, status: previous.status, owner: previous.owner, ...hiddens(previous.data) } : {},
        { title, status, owner, ...hiddens(data) });
      return parse(fetchRecord.get(account.barangay, key, id));
    });
  }

  function list(account, key, params, exporting = false) {
    const filters = ['r.barangay = ?', 'r.module = ?'];
    const values = [account.barangay, key];
    const q = params.get('q')?.trim().slice(0, 100);
    let source = 'records r';
    if (q?.length >= 3) {
      source = 'record_search JOIN records r ON r.rowid = record_search.rowid';
      filters.push('record_search MATCH ?');
      values.push('"' + q.replaceAll('"', '""') + '"');
    } else if (q) {
      filters.push('(instr(lower(r.title),lower(?)) > 0 OR instr(lower(r.contact),lower(?)) > 0 OR instr(lower(r.id),lower(?)) > 0)');
      values.push(q, q, q);
    }
    for (const field of ['status', 'source']) {
      if (params.get(field)) {
        filters.push(`r.${field} = ?`);
        values.push(params.get(field));
      }
    }
    if (key === 'residents') {
      if (params.get('gender')) { filters.push("json_extract(r.data,'$.gender')=?"); values.push(params.get('gender')); }
      if (params.get('sector')) {
        filters.push("EXISTS (SELECT 1 FROM json_each(r.data,'$.sector') WHERE value=?)");
        values.push(params.get('sector'));
      }
      if (params.get('digitalId') === 'issued') filters.push("json_extract(r.data,'$.digitalId') IS NOT NULL");
      if (params.get('digitalId') === 'unissued') filters.push("json_extract(r.data,'$.digitalId') IS NULL");
    }
    const dateColumn = key === 'residents' ? 'r.created' : "coalesce(json_extract(r.data,'$.date'),r.created)";
    const from = params.get('from');
    const to = params.get('to');
    if (date.test(from || '')) { filters.push(dateColumn + ' >= ?'); values.push(from); }
    if (date.test(to || '')) { filters.push(dateColumn + ' <= ?'); values.push(to + 'T23:59:59.999'); }
    const predicate = ' WHERE ' + filters.join(' AND ');
    const size = [10, 25, 50, 100].includes(Number(params.get('size'))) ? Number(params.get('size')) : 10;
    const total = db.prepare('SELECT count(*) AS count FROM ' + source + predicate).get(...values).count;
    const page = Math.min(Math.max(1, Math.floor(Number(params.get('page')) || 1)), Math.max(1, Math.ceil(total / size)));
    const sort = { name: 'r.title COLLATE NOCASE ASC', oldest: 'r.created ASC', updated: 'r.updated DESC' }[params.get('sort')];
    if (exporting && total > 50_000) fail(400, 'Narrow your filters to export up to 50,000 rows.');
    const fields = `r.id,r.title,r.status,r.source,r.created,r.updated,
      json_extract(r.data,'$.gender') AS gender,json_extract(r.data,'$.birthDate') AS birthDate,
      json_extract(r.data,'$.stock') AS stock,json_extract(r.data,'$.low') AS low,
      json_extract(r.data,'$.expiry') AS expiry`;
    const rows = db.prepare('SELECT ' + fields + ' FROM ' + source + predicate +
      ' ORDER BY ' + (typeof sort === 'string' ? sort : 'r.created DESC') + ', r.id DESC LIMIT ? OFFSET ?')
      .all(...values, exporting ? total : size, exporting ? 0 : (page - 1) * size);
    return { rows, total, page, size };
  }

  function dashboard(account, healthOnly, params) {
    const from = params.get('from');
    const to = params.get('to');
    const range = [date.test(from || '') ? from : '', date.test(to || '') ? to + 'T23:59:59.999Z' : '9999'];
    const counts = db.prepare(`SELECT module,count(*) AS total,
      sum(CASE WHEN status IN ('Pending','Unverified','Filed') THEN 1 ELSE 0 END) AS attention
      FROM records WHERE barangay=? AND created BETWEEN ? AND ? GROUP BY module`).all(account.barangay, ...range);
    if (!healthOnly && allowed(account, 'incidents', 'view')) {
      const incident = db.prepare("SELECT count(*) AS total, sum(stage<>'Resolved') AS attention FROM reports WHERE barangay=? AND received BETWEEN ? AND ?")
        .get(account.barangay, ...range);
      counts.push({ module: 'incidents', ...incident });
    }
    const permitted = counts.filter(item => allowed(account, item.module, 'view') && (!healthOnly || modules[item.module].health));
    const monthly = db.prepare(`SELECT module,substr(created,1,7) AS month,count(*) AS total FROM records
      WHERE barangay=? AND created BETWEEN ? AND ? GROUP BY module,month ORDER BY month DESC`).all(account.barangay, ...range);
    const totals = new Map();
    for (const row of monthly) {
      if (permitted.some(item => item.module === row.module)) totals.set(row.month, (totals.get(row.month) || 0) + row.total);
    }
    return { counts: permitted, months: [...totals].slice(0, 12), barangay: findBarangay.get(account.barangay).name };
  }

  function incident(account, method, id, action, payload, params) {
    check(account, 'incidents', method === 'GET' ? 'view' : 'edit');
    if (!id) {
      const q = text(params.get('q') || '', 100);
      const status = params.get('status') || '';
      const severity = params.get('severity') || '';
      const from = params.get('from') || '';
      const to = params.get('to') || '9999';
      const args = [account.barangay, q, q, q, status, status, severity, severity, from, to + 'T23:59:59.999Z'];
      const where = `WHERE barangay=? AND (instr(lower(category),lower(?))>0 OR instr(lower(remarks),lower(?))>0 OR instr(id,?)>0)
        AND (?='' OR stage=?) AND (?='' OR json_extract(response,'$.severity')=?) AND received BETWEEN ? AND ?`;
      const total = db.prepare('SELECT count(*) AS total FROM reports ' + where).get(...args).total;
      const size = [10, 25, 50, 100].includes(Number(params.get('size'))) ? Number(params.get('size')) : 10;
      const page = Math.min(Math.max(1, Math.floor(Number(params.get('page')) || 1)), Math.max(1, Math.ceil(total / size)));
      const query = `SELECT id,category AS title,stage AS status,received AS created,received AS updated,
        'Mobile' AS source,latitude,longitude,json_extract(response,'$.severity') AS severity FROM reports ${where}`;
      const rows = db.prepare(query + ' ORDER BY received DESC LIMIT ? OFFSET ?').all(...args,size,(page-1)*size);
      // shortcut: cap map markers to the latest 250 matches; use clustered map queries for larger deployments.
      const pins = db.prepare(query + ' AND latitude IS NOT NULL AND longitude IS NOT NULL ORDER BY received DESC LIMIT 250').all(...args);
      return { rows, pins, total, page, size };
    }
    const row = db.prepare('SELECT * FROM reports WHERE id=? AND barangay=?').get(id, account.barangay);
    if (!row) fail(404, 'Incident not found.');
    const data = JSON.parse(row.response);
    if (method === 'GET' && action === 'photo') {
      if (!row.photo) fail(404, 'Photo unavailable.');
      audit(account, 'incidents', 'view photo', id);
      return { binary: row.photo, mime: 'image/jpeg' };
    }
    if (method === 'GET') {
      audit(account, 'incidents', 'view', id);
      const { photo, response, ...report } = row;
      return { ...report, title: row.category, status: row.stage, data, hasPhoto: Boolean(photo), created: row.received, source: 'Mobile',
        history: history(account, 'incidents', id) };
    }
    const next = transition(modules.incidents, row.stage, payload.status);
    const changes = readFields('incidents', payload.data, account.barangay);
    if (next === 'Dispatched' && !changes.responder) fail(400, 'Assign a responder before dispatching.');
    transaction(() => {
      db.prepare('UPDATE reports SET stage=?,response=? WHERE id=? AND barangay=?').run(next, JSON.stringify(changes), id, account.barangay);
      audit(account, 'incidents', 'edit', id, { status: row.stage, ...data }, { status: next, ...changes });
    });
    return { id, status: next };
  }

  function history(account, key, id) {
    return db.prepare("SELECT actor,action,at,changes FROM activity WHERE barangay=? AND module=? AND record=? AND action IN ('create','edit','issue ID','dispense') ORDER BY activity.id DESC LIMIT 100")
      .all(account.barangay, key, id).map(row => ({ ...row, changes: JSON.parse(row.changes) }));
  }

  async function handle({ account, method, path, params, read }) {
    const [, key, id, action] = path.split('/');
    if (key === 'public' && method === 'GET') {
      const barangay = findBarangay.get(params.get('barangay') || account?.barangay || 'local');
      if (!barangay) fail(404, 'Barangay not found.');
      const events = db.prepare(`SELECT title,json_extract(data,'$.date') AS date,json_extract(data,'$.venue') AS venue,
        json_extract(data,'$.organizer') AS organizer,json_extract(data,'$.limit') AS participantLimit,
        json_extract(data,'$.details') AS details
        FROM records WHERE barangay=? AND module IN ('events','health-events')
        AND json_extract(data,'$.date')>=? ORDER BY date LIMIT 50`).all(barangay.id, now().slice(0, 10));
      return { barangay, events };
    }
    if (!account) fail(401, 'Sign in to continue.');
    if (key === 'catalog' && method === 'GET') {
      const catalog = Object.fromEntries(Object.keys(modules).map(key => [key, actions.filter(action => allowed(account, key, action))])
        .filter(([, permissions]) => permissions.includes('view')));
      return { permissions: catalog, barangay: findBarangay.get(account.barangay) };
    }
    if (key === 'notifications' && method === 'GET') {
      const incidents = allowed(account, 'incidents', 'view')
        ? db.prepare("SELECT count(*) AS count FROM reports WHERE barangay=? AND stage='Received'").get(account.barangay).count : 0;
      const documents = db.prepare("SELECT module,count(*) AS count FROM records WHERE barangay=? AND status='Pending' GROUP BY module")
        .all(account.barangay).filter(row => allowed(account, row.module, 'view')).reduce((sum,row) => sum + row.count, 0);
      const latest = allowed(account, 'incidents', 'view')
        ? db.prepare('SELECT id,received FROM reports WHERE barangay=? ORDER BY received DESC,id DESC LIMIT 1').get(account.barangay) : null;
      return { incidents, documents, latest: latest?.id || null };
    }
    if (key === 'me') {
      if (account.role !== 'user') fail(403, 'Use a resident account.');
      const row = db.prepare("SELECT * FROM records WHERE barangay=? AND module='residents' AND owner=?").get(account.barangay, account.username);
      if (method === 'POST') return save(account, 'residents', await read(), row, true);
      if (method === 'GET') return row ? parse(row) : null;
    }
    if (!Object.hasOwn(modules, key)) fail(404, 'Module not found.');
    if (key === 'incidents') {
      if (method !== 'GET' && (method !== 'POST' || !id || action)) fail(405, 'Method unavailable.');
      if (method === 'POST') check(account, key, 'edit');
      return incident(account, method, id, action, method === 'POST' ? await read() : null, params);
    }
    if (key === 'tracking') {
      if (method === 'POST') {
        check(account, key, 'create');
        if (account.userType !== 'Tanod') fail(403, 'GPS sharing is limited to signed-in tanods.');
        const { latitude, longitude, battery } = await read();
        if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
          (battery != null && (!Number.isInteger(battery) || battery < 0 || battery > 100))) fail(400, 'Invalid GPS position.');
        db.prepare(`INSERT INTO tanod_position VALUES (?,?,?,?,?,?) ON CONFLICT(barangay,username)
          DO UPDATE SET latitude=excluded.latitude,longitude=excluded.longitude,battery=excluded.battery,updated=excluded.updated`)
          .run(account.barangay, account.username, latitude, longitude, battery ?? null, now());
        return { saved: true };
      }
      check(account, key, 'view');
      return { rows: db.prepare('SELECT username,latitude,longitude,battery,updated FROM tanod_position WHERE barangay=? ORDER BY username').all(account.barangay)
        .map(row => ({ ...row, status: Date.now() - Date.parse(row.updated) < 90000 ? 'Active' : Date.now() - Date.parse(row.updated) < 600000 ? 'Offline' : 'Lost' })) };
    }
    if (key === 'dashboard' || key === 'reports' || key === 'health-overview') {
      check(account, key, 'view');
      return dashboard(account, key === 'health-overview', params);
    }
    if (key === 'accounts') {
      check(account, key, method === 'GET' ? 'view' : 'edit');
      if (method === 'GET') {
        return { rows: db.prepare('SELECT username,role,user_type AS userType FROM accounts WHERE barangay=? ORDER BY username').all(account.barangay),
          rules: db.prepare('SELECT user_type,module,actions FROM permissions WHERE barangay=? ORDER BY user_type,module').all(account.barangay) };
      }
      const { userType, module, permissions } = await read();
      if (!types.includes(userType) || !Object.hasOwn(modules, module) || administration.has(module) ||
        !Array.isArray(permissions) || permissions.some(value => !actions.includes(value))) fail(400, 'Choose a valid user type, module and actions.');
      if (modules[module].health && !residentHealth.has(userType)) fail(400, 'Health modules require a health station user type.');
      if (permissions.some(value => value !== 'view') && !permissions.includes('view')) fail(400, 'Enable view before granting another action.');
      const previous = preference.get(account.barangay, userType, module);
      transaction(() => {
        db.prepare(`INSERT INTO permissions VALUES (?,?,?,?) ON CONFLICT(barangay,user_type,module)
          DO UPDATE SET actions=excluded.actions`).run(account.barangay, userType, module, JSON.stringify([...new Set(permissions)]));
        audit(account, 'accounts', 'edit permissions', userType + '/' + module,
          { permissions: previous ? JSON.parse(previous.actions) : 'Default' }, { permissions });
      });
      return { saved: true };
    }
    if (key === 'audit') {
      check(account, key, 'view');
      const before = Number(params.get('before')) || Number.MAX_SAFE_INTEGER;
      const page = db.prepare('SELECT * FROM activity WHERE barangay=? AND id<? ORDER BY id DESC LIMIT 100').all(account.barangay, before);
      const rows = page.filter(row => !Object.hasOwn(modules, row.module) || !modules[row.module].health || allowed(account, row.module, 'view'));
      return { rows, next: page.length === 100 ? page.at(-1).id : null };
    }
    if (key === 'barangays') {
      check(account, key, method === 'GET' ? 'view' : 'create');
      if (method === 'GET') return { rows: db.prepare('SELECT * FROM barangays ORDER BY name').all() };
      const data = await read();
      if (!slug.test(data.id || '')) fail(400, 'Use 2–40 lowercase letters, numbers or hyphens for the barangay code.');
      const name = text(data.name, 100, true);
      transaction(() => {
        if (!db.prepare('INSERT OR IGNORE INTO barangays VALUES (?,?)').run(data.id, name).changes) fail(409, 'That barangay code already exists.');
        audit(account, key, 'create', data.id, {}, { name });
      });
      return { saved: true };
    }

    check(account, key, method === 'GET' ? 'view' : method === 'DELETE' ? 'delete' : id ? 'edit' : 'create');
    if (!id) {
      if (method === 'DELETE') fail(405, 'Choose a record to delete.');
      if (method === 'POST') {
        const payload = await read();
        return save(account, key, payload);
      }
      const exporting = params.get('export') === 'csv';
      const result = list(account, key, params, exporting);
      if (!exporting) return result;
      audit(account, key, 'export');
      return { file: csv([['Record number','Name','Gender','Status','Source','Registered'],
        ...result.rows.map(row => [row.id,row.title,row.gender,row.status,row.source,row.created])]), filename: key + '.csv' };
    }
    const row = fetchRecord.get(account.barangay, key, id);
    if (!row) fail(404, 'Record not found.');
    if (method === 'GET') {
      if (action === 'print') {
        if (!modules[key].print && !(key === 'residents' && parse(row).data.digitalId)) fail(400, 'A printout is unavailable for this record.');
        audit(account, key, 'print', id);
      } else {
        audit(account, key, 'view', id);
      }
      return { ...parse(row), barangayName: findBarangay.get(account.barangay).name, history: history(account, key, id) };
    }
    if (method === 'DELETE') {
      if (key === 'residents' || key === 'businesses' || key === 'blotters') {
        const linkedField = { residents: 'residentId', businesses: 'business', blotters: 'blotter' }[key];
        if (db.prepare('SELECT 1 FROM records WHERE barangay=? AND json_extract(data,?)=? LIMIT 1').get(account.barangay, '$.' + linkedField, id)) {
          fail(409, 'This record is linked to another record.');
        }
      }
      transaction(() => {
        db.prepare('DELETE FROM records WHERE barangay=? AND module=? AND id=?').run(account.barangay, key, id);
        audit(account, key, 'delete', id, { title: row.title, status: row.status, ...hiddens(parse(row).data) });
      });
      return { saved: true };
    }
    if (action === 'dispense' && key === 'medicines') {
      const payload = await read();
      const quantity = Number(payload.quantity);
      if (!Number.isSafeInteger(quantity) || quantity < 1) fail(400, 'Enter a positive whole quantity.');
      const resident = payload.residentId ? related(account.barangay,'residents',text(payload.residentId,36,true)) : null;
      return transaction(() => {
        const current = parse(fetchRecord.get(account.barangay, key, id)).data;
        if (current.expiry && current.expiry < now().slice(0,10)) fail(400, 'This stock is expired.');
        const before = Number(current.stock || 0);
        if (quantity > before) fail(400, 'The quantity exceeds current stock.');
        current.stock = String(before - quantity);
        current.dispensed = String(Number(current.dispensed || 0) + quantity);
        db.prepare('UPDATE records SET data=?,updated=? WHERE barangay=? AND module=? AND id=?')
          .run(JSON.stringify(current),now(),account.barangay,key,id);
        audit(account,key,'dispense',id,{stock:before},{stock:before-quantity,quantity,residentId:resident?.id ?? null});
        return { saved:true };
      });
    }
    if (action === 'issue-id' && key === 'residents') {
      const data = parse(row).data;
      if (row.status !== 'Verified' || !data.photo) fail(400, 'Verify the resident and attach an ID photo first.');
      if (!data.digitalId) {
        data.digitalId = now();
        transaction(() => {
          db.prepare('UPDATE records SET data=?,updated=? WHERE barangay=? AND module=? AND id=?')
            .run(JSON.stringify(data), now(), account.barangay, key, id);
          audit(account, key, 'issue ID', id, {}, { digitalId: data.digitalId });
        });
      }
      return { issued: data.digitalId };
    }
    return save(account, key, await read(), row);
  }

  return { handle, audit, allowed, findBarangay, platform };
}





