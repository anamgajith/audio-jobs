// Needs the database: docker compose up -d --wait
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createServer } from '../src/server.ts';
import { testDatabase } from './db.ts';

async function uploadWith(t: TestContext, db: Parameters<typeof createServer>[0]['db']) {
  const dir = await mkdtemp(join(tmpdir(), 'jobs-'));
  const server = createServer({ uploadDir: dir, maxBytes: 1024, db });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    server.close();
    await rm(dir, { recursive: true, force: true });
  });
  const form = new FormData();
  form.set('file', new Blob([Buffer.from('RIFF\0\0\0\0WAVE')]), 'a.wav');
  const port = (server.address() as AddressInfo).port;
  const res = await fetch(`http://127.0.0.1:${port}/jobs`, { method: 'POST', body: form });
  return { res, files: await readdir(dir) };
}

test('an upload creates a pending job that points at the file', async (t) => {
  const { pool, drop } = await testDatabase();
  t.after(drop);
  const { res, files } = await uploadWith(t, pool);
  assert.equal(res.status, 201);
  const { id } = (await res.json()) as { id: string };
  const { rows } = await pool.query('SELECT status, file_path FROM jobs WHERE id = $1', [id]);
  assert.deepEqual(rows, [{ status: 'pending', file_path: files[0] }]);
});

test('a failed insert removes the saved file', async (t) => {
  t.mock.method(console, 'error', () => {});
  const db = { query: async () => Promise.reject(new Error('database is down')) };
  const { res, files } = await uploadWith(t, db);
  assert.equal(res.status, 500);
  assert.deepEqual(files, []);
});
