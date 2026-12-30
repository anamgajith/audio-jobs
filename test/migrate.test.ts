// Needs the database: docker compose up -d --wait
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { testDatabase } from './db.ts';

test('upgrading an existing table keeps its jobs and adds the new columns', async (t) => {
  const { pool, drop } = await testDatabase({ upgrade: false }); // the OLD table
  t.after(drop);
  await pool.query("INSERT INTO jobs (file_path, status) VALUES ('stuck.wav', 'processing')");

  for (const file of ['002_leases.sql', '003_results.sql']) {
    await pool.query(await readFile(new URL(`../db/${file}`, import.meta.url), 'utf8'));
  }

  const { rows } = await pool.query(
    'SELECT file_path, status, attempts, lease_expires_at, result, claim_id FROM jobs',
  );
  assert.equal(rows.length, 1, 'the old job is still there');
  assert.deepEqual(rows[0], {
    file_path: 'stuck.wav',
    status: 'pending', // queued again
    attempts: 0,
    lease_expires_at: null,
    result: null,
    claim_id: null,
  });
  // Both new states must be accepted
  await pool.query("INSERT INTO jobs (file_path, status) VALUES ('a', 'done'), ('b', 'failed')");
});
