// Needs the database: docker compose up -d --wait
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimJob } from '../src/worker.ts';
import { testDatabase } from './db.ts';

test('two workers never claim the same job', async (t) => {
  const { pool, drop } = await testDatabase();
  t.after(drop);
  await pool.query("INSERT INTO jobs (file_path) SELECT 'a.wav' FROM generate_series(1, 50)");

  // Each "worker" claims until the queue is empty. The pool gives their
  // concurrent queries separate connections, like two real processes.
  const work = async () => {
    const claimed: string[] = [];
    let id: string | null;
    while ((id = await claimJob(pool))) claimed.push(id);
    return claimed;
  };
  const all = (await Promise.all([work(), work()])).flat();

  const unique = new Set(all).size;
  assert.equal(unique, 50, 'every job should be claimed');
  assert.equal(all.length, unique, `${all.length - unique} claims were duplicates`);
});
