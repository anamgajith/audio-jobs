import { setTimeout as sleep } from 'node:timers/promises';
import type pg from 'pg';
import { createPool } from './db.ts';

// How long a claim lasts unless renewed. A dead worker's job waits this long.
const LEASE = '30 seconds';
// Claims allowed per job, counted on claim: a dead worker cannot count later.
export const MAX_ATTEMPTS = 3;

// claimId is new on every claim, so an older claim of the same job is refused.
export type Claim = { id: string; claimId: string };

// Picks and marks a job in one statement. SKIP LOCKED makes other workers
// pass over a row that is being claimed instead of taking it or waiting.
// now() is the database's clock, so workers' own clocks do not matter.
export async function claimJob(db: pg.Pool, lease = LEASE): Promise<Claim | null> {
  const { rows } = await db.query<Claim>(
    `UPDATE jobs SET status = 'processing', lease_expires_at = now() + $1::interval,
         attempts = attempts + 1, claim_id = gen_random_uuid()
       WHERE id = (
         SELECT id FROM jobs
         WHERE status = 'pending'
            OR (status = 'processing' AND lease_expires_at < now() AND attempts < $2)
         ORDER BY created_at LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
     RETURNING id, claim_id AS "claimId"`,
    [lease, MAX_ATTEMPTS],
  );
  return rows[0] ?? null;
}

// A job whose last allowed worker died has nobody to report it, so the next
// worker to look for work marks it failed.
export async function failDeadJobs(db: pg.Pool): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    `UPDATE jobs SET status = 'failed', lease_expires_at = NULL
       WHERE status = 'processing' AND lease_expires_at < now() AND attempts >= $1
     RETURNING id`,
    [MAX_ATTEMPTS],
  );
  return rows.map((row) => row.id);
}

// Saves the result only for the latest claim. false means: not yours any more.
export async function finishJob(db: pg.Pool, claim: Claim, result: string): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE jobs SET status = 'done', result = $3, lease_expires_at = NULL
       WHERE id = $1 AND claim_id = $2 AND status = 'processing'`,
    [claim.id, claim.claimId, result],
  );
  return rowCount === 1;
}

// "Still here": restarts the lease. false means the job is no longer ours.
export async function renewLease(db: pg.Pool, claim: Claim, lease = LEASE): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE jobs SET lease_expires_at = now() + $3::interval
       WHERE id = $1 AND claim_id = $2 AND status = 'processing'`,
    [claim.id, claim.claimId, lease],
  );
  return rowCount === 1;
}

// Stands in for transcription: wait, then save. false means the job was lost.
export async function processJob(
  db: pg.Pool,
  claim: Claim,
  workMs: number,
  { lease = LEASE, renewMs = 10_000 } = {},
): Promise<boolean> {
  const lost = new AbortController();
  const timer = setInterval(() => {
    renewLease(db, claim, lease)
      .then((ours) => {
        if (!ours) lost.abort(); // someone else has it: stop working
      })
      // An error is not a "no": the next renewal may get through in time.
      .catch((err: Error) => console.error('could not renew:', err.message));
  }, renewMs);
  try {
    await sleep(workMs, undefined, { signal: lost.signal });
    return await finishJob(db, claim, 'processed (simulated)');
  } catch (err) {
    if (lost.signal.aborted) return false;
    throw err;
  } finally {
    clearInterval(timer);
  }
}

if (import.meta.main) {
  const pool = createPool();
  const workMs = Number(process.env.WORK_MS ?? 5000); // the pretend work
  console.log('worker waiting for jobs');
  while (true) {
    try {
      for (const dead of await failDeadJobs(pool)) console.log(`failed ${dead}`);
      const job = await claimJob(pool);
      if (job) {
        console.log(`processing ${job.id}`);
        const saved = await processJob(pool, job, workMs);
        console.log(saved ? `done ${job.id}` : `lost ${job.id}, result dropped`);
        continue; // there may be more waiting
      }
    } catch (err) {
      console.error('worker error:', (err as Error).message);
    }
    await sleep(1000);
  }
}
