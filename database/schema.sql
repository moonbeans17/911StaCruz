CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY, category TEXT NOT NULL, remarks TEXT NOT NULL,
  latitude REAL, longitude REAL, accuracy REAL, photo BLOB,
  received TEXT NOT NULL, reviewed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS service_requests (
  id TEXT PRIMARY KEY, type TEXT NOT NULL, name TEXT NOT NULL, contact TEXT NOT NULL,
  details TEXT NOT NULL, received TEXT NOT NULL, reviewed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS accounts (
  username TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('admin', 'staff', 'user')),
  salt BLOB NOT NULL, hash BLOB NOT NULL
);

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
