// Needs the database: docker compose up -d --wait
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { claimJob, processJob, renewLease } from '../src/worker.ts';
import { testDatabase } from './db.ts';

test('a healthy worker keeps a job that outlasts its lease', async (t) => {
  const { pool, drop } = await testDatabase();
  t.after(drop);
  await pool.query("INSERT INTO jobs (file_path) VALUES ('a.wav')");

  // Seconds instead of half a minute: a 1s lease and 2.5s of work.
  const job = await claimJob(pool, '1 second');
  assert.ok(job);
  const working = processJob(pool, job, 2500, { lease: '1 second', renewMs: 300 });

  // A second worker looks after the first lease would have run out.
  await sleep(1500);
  const stolen = await claimJob(pool);
  const saved = await working;

  assert.equal(stolen, null, 'nobody should take a job from a healthy worker');
  assert.equal(saved, true, 'the healthy worker should save its result');
});

test('a worker that lost its job cannot renew it', async (t) => {
  const { pool, drop } = await testDatabase();
  t.after(drop);
  await pool.query("INSERT INTO jobs (file_path) VALUES ('a.wav')");
  const old = await claimJob(pool);
  assert.ok(old);
  await pool.query("UPDATE jobs SET lease_expires_at = now() - interval '1 second'");
  const fresh = await claimJob(pool);
  assert.ok(fresh);

  assert.equal(await renewLease(pool, old), false);
  assert.equal(await renewLease(pool, fresh), true);
});

test('a worker stops as soon as a renewal says the job is not its own', async (t) => {
  const { pool, drop } = await testDatabase();
  t.after(drop);
  await pool.query("INSERT INTO jobs (file_path) VALUES ('a.wav')");
  const job = await claimJob(pool);
  assert.ok(job);

  const started = Date.now();
  const working = processJob(pool, job, 3000, { renewMs: 200 });
  // Someone else takes the job: it now carries a different slip.
  await pool.query('UPDATE jobs SET claim_id = gen_random_uuid()');

  assert.equal(await working, false);
  assert.ok(Date.now() - started < 1500, 'should stop early, not finish the 3s of work');
});
