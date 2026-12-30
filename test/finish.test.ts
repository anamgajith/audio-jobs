// Needs the database: docker compose up -d --wait
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimJob, finishJob } from '../src/worker.ts';
import { testDatabase } from './db.ts';

test('a worker that lost its lease cannot write over the new owner', async (t) => {
  const { pool, drop } = await testDatabase();
  t.after(drop);
  await pool.query("INSERT INTO jobs (file_path) VALUES ('a.wav')");

  // The slow worker claims, stalls, and its lease runs out.
  const slow = await claimJob(pool);
  assert.ok(slow);
  await pool.query("UPDATE jobs SET lease_expires_at = now() - interval '1 second'");
  const fresh = await claimJob(pool);
  assert.ok(fresh);

  // The slow worker wakes up while the new owner is still working.
  assert.equal(await finishJob(pool, slow, 'old result'), false, 'the old claim must be refused');

  assert.equal(await finishJob(pool, fresh, 'new result'), true);
  const { rows } = await pool.query('SELECT status, result FROM jobs');
  assert.deepEqual(rows, [{ status: 'done', result: 'new result' }]);
});
