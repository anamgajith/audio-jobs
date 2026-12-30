// Needs the database: docker compose up -d --wait
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimJob, failDeadJobs } from '../src/worker.ts';
import { testDatabase } from './db.ts';

test('a job whose worker dies three times is failed, not claimed a fourth time', async (t) => {
  const { pool, drop } = await testDatabase();
  t.after(drop);
  await pool.query("INSERT INTO jobs (file_path) VALUES ('a.wav')");
  const { rows: [{ id }] } = await pool.query('SELECT id FROM jobs');

  // Three workers in a row claim it and die without reporting anything.
  for (let attempt = 1; attempt <= 3; attempt++) {
    assert.equal((await claimJob(pool))?.id, id, `attempt ${attempt} should get the job`);
    await pool.query("UPDATE jobs SET lease_expires_at = now() - interval '1 second'");
  }

  // Refused even before the job is marked failed.
  assert.equal(await claimJob(pool), null, 'there should be no fourth attempt');
  assert.deepEqual(await failDeadJobs(pool), [id]);

  const { rows } = await pool.query('SELECT status, attempts FROM jobs');
  assert.deepEqual(rows, [{ status: 'failed', attempts: 3 }]);
});

test('failDeadJobs leaves alone jobs that can still succeed', async (t) => {
  const { pool, drop } = await testDatabase();
  t.after(drop);
  // A healthy third attempt, and a dead first attempt that deserves a retry.
  await pool.query(`INSERT INTO jobs (file_path, status, attempts, lease_expires_at) VALUES
    ('busy.wav',  'processing', 3, now() + interval '30 seconds'),
    ('retry.wav', 'processing', 1, now() - interval '1 second')`);

  assert.deepEqual(await failDeadJobs(pool), []);
});
