import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export async function openDatabase() {
  const connection = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (connection) {
    const { openPostgres } = await import('./postgres.mjs');
    return openPostgres(connection);
  }
  if (process.env.VERCEL) throw new Error('Set DATABASE_URL to the Neon connection string.');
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
  db.transaction = async run => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = await run();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  return db;
}
