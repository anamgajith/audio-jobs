// A throwaway copy of the schema, so tests never touch your real jobs.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createPool } from '../src/db.ts';

export async function testDatabase() {
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const pool = createPool({ options: `-c search_path=${schema}` });
  await pool.query(`CREATE SCHEMA ${schema}`);
  await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  const drop = async () => {
    await pool.query(`DROP SCHEMA ${schema} CASCADE`);
    await pool.end();
  };
  return { pool, drop };
}
