import { setTimeout as sleep } from 'node:timers/promises';
import type pg from 'pg';
import { createPool } from './db.ts';

// Picks and marks a job in one statement. SKIP LOCKED makes other workers
// pass over a row that is being claimed instead of taking it or waiting.
export async function claimJob(db: pg.Pool): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(
    `UPDATE jobs SET status = 'processing'
       WHERE id = (
         SELECT id FROM jobs WHERE status = 'pending'
         ORDER BY created_at LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
     RETURNING id`,
  );
  return rows[0]?.id ?? null;
}

if (import.meta.main) {
  const pool = createPool();
  console.log('worker waiting for jobs');
  while (true) {
    try {
      const id = await claimJob(pool);
      if (id) {
        console.log(`processing ${id}`);
        continue; // there may be more waiting
      }
    } catch (err) {
      console.error('could not claim a job:', (err as Error).message);
    }
    await sleep(1000);
  }
}
