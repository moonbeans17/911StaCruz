import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import pg from 'pg';

export async function openPostgres(connectionString) {
  const pool = new pg.Pool({
    connectionString, max: 3, connectionTimeoutMillis: 8000, idleTimeoutMillis: 15000,
    types: { getTypeParser: (oid, format) => oid === 20 ? Number : pg.types.getTypeParser(oid, format) }
  });
  const context = new AsyncLocalStorage();
  const query = (sql, params) => (context.getStore() || pool).query(sql, params);

  async function transaction(run) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await context.run(client, run);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  const schema = readFileSync(new URL('./postgres.sql', import.meta.url), 'utf8');
  try {
    await transaction(async () => {
      await query('SELECT pg_advisory_xact_lock(911571)');
      await query(schema);
    });
  } catch (error) {
    await pool.end();
    throw error;
  }

  return {
    postgres: true,
    transaction,
    prepare(sql) {
      let index = 0;
      const statement = sql.replaceAll('?', () => '$' + ++index).replace(/\binstr\(/gi, 'strpos(');
      const execute = args => query(statement, args);
      return {
        async get(...args) { return (await execute(args)).rows[0]; },
        async all(...args) { return (await execute(args)).rows; },
        async run(...args) { return { changes: (await execute(args)).rowCount }; }
      };
    }
  };
}
