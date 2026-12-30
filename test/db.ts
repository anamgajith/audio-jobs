// A throwaway copy of the schema, so tests never touch your real jobs.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createPool } from '../src/db.ts';

// Applies schema.sql, then the upgrades (unless a test wants the old table).
export async function testDatabase({ upgrade = true } = {}) {
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const pool = createPool({ options: `-c search_path=${schema}` });
  await pool.query(`CREATE SCHEMA ${schema}`);
  const files = upgrade ? ['schema.sql', '002_leases.sql', '003_results.sql'] : ['schema.sql'];
  for (const file of files) {
    await pool.query(await readFile(new URL(`../db/${file}`, import.meta.url), 'utf8'));
  }
  const drop = async () => {
    await pool.query(`DROP SCHEMA ${schema} CASCADE`);
    await pool.end();
  };
  return { pool, drop };
}
