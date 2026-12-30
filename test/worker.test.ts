// Needs the database: docker compose up -d --wait
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimJob } from '../src/worker.ts';
import { testDatabase } from './db.ts';

test('claims pending jobs oldest first, then finds nothing', async (t) => {
  const { pool, drop } = await testDatabase();
  t.after(drop);
  const add = async (age: string) => {
    const { rows } = await pool.query(
      'INSERT INTO jobs (file_path, created_at) VALUES ($1, now() - $2::interval) RETURNING id',
      ['a.wav', age],
    );
    return rows[0].id as string;
  };
  const newer = await add('1 minute');
  const older = await add('2 minutes');

  assert.equal((await claimJob(pool))?.id, older);
  assert.equal((await claimJob(pool))?.id, newer);
  assert.equal(await claimJob(pool), null);

  const { rows } = await pool.query('SELECT DISTINCT status FROM jobs');
  assert.deepEqual(rows, [{ status: 'processing' }]);
});
