// Needs the database: docker compose up -d --wait
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimJob } from '../src/worker.ts';
import { testDatabase } from './db.ts';

test('a job whose worker died is claimed again once its lease expires', async (t) => {
  const { pool, drop } = await testDatabase();
  t.after(drop);
  await pool.query("INSERT INTO jobs (file_path) VALUES ('a.wav')");

  // Worker 1 claims the job and dies: it never touches the row again.
  const id = (await claimJob(pool))?.id;
  const { rows } = await pool.query('SELECT lease_expires_at > now() AS live FROM jobs');
  assert.equal(rows[0].live, true, 'a claim should set a lease in the future');

  // While the lease is live, nobody else gets the job.
  assert.equal(await claimJob(pool), null);

  // Pretend time passed, instead of making the test sleep.
  await pool.query("UPDATE jobs SET lease_expires_at = now() - interval '1 second'");

  assert.equal((await claimJob(pool))?.id, id, 'worker 2 should get the dead worker\'s job');
});

test('two workers never reclaim the same expired job', async (t) => {
  const { pool, drop } = await testDatabase();
  t.after(drop);
  // 50 jobs whose workers all died: still 'processing', lease in the past.
  await pool.query(`INSERT INTO jobs (file_path, status, lease_expires_at)
    SELECT 'a.wav', 'processing', now() - interval '1 second' FROM generate_series(1, 50)`);

  const work = async () => {
    const claimed: string[] = [];
    let job;
    while ((job = await claimJob(pool))) claimed.push(job.id);
    return claimed;
  };
  const all = (await Promise.all([work(), work()])).flat();

  assert.equal(new Set(all).size, 50, 'every expired job should be reclaimed');
  assert.equal(all.length, 50, 'no job should be reclaimed twice');
});
