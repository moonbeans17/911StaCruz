import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export function openDatabase() {
  const directory = new URL('./data/', import.meta.url);
  const current = new URL('reports.sqlite', directory);
  const legacy = new URL('../data/reports.sqlite', import.meta.url);
  let path = process.env.SOS_DB;
  if (!path) {
    // Older checkouts can keep using their database until it is moved.
    path = !existsSync(current) && existsSync(legacy) ? legacy : current;
    if (path === current) mkdirSync(directory, { recursive: true });
  }
  const db = new DatabaseSync(path);
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  return db;
}
