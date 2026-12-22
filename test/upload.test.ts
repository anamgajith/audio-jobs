import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createServer } from '../src/server.ts';

let dir: string;
let server: http.Server;
let url: string;
let inserted: unknown[] = [];
const db = {
  query: async (_sql: string, values: unknown[]) => {
    inserted = values;
    return { rows: [{ id: 'test-id', status: 'pending' }] };
  },
};

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'uploads-'));
  server = createServer({ uploadDir: dir, maxBytes: 1024, db });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/jobs`;
});
afterEach(async () => {
  for (const f of await readdir(dir)) await rm(join(dir, f));
});
after(async () => {
  server.close();
  await rm(dir, { recursive: true, force: true });
});

const wav = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE'), Buffer.alloc(100)]);

function upload(bytes: Buffer | string, name = 'a.wav', field = 'file') {
  const form = new FormData();
  form.set(field, new Blob([new Uint8Array(Buffer.from(bytes))], { type: 'audio/wav' }), name);
  return fetch(url, { method: 'POST', body: form });
}

async function rejected(response: Response, status: number) {
  assert.equal(response.status, status);
  assert.deepEqual(await readdir(dir), [], 'nothing should be left on disk');
}

test('saves audio under a server-chosen name', async () => {
  const res = await upload(wav, '../../evil.exe');
  assert.equal(res.status, 201);
  const [file] = await readdir(dir);
  assert.match(file!, /^[0-9a-f-]{36}\.wav$/);
  assert.deepEqual(inserted, [file]);
});

test('rejects text that claims to be audio', async () => rejected(await upload('hello'), 415));
test('rejects an empty file', async () => rejected(await upload(''), 415));
test('rejects a file over the limit', async () =>
  rejected(await upload(Buffer.concat([wav, Buffer.alloc(2000)])), 413));
test('rejects a missing file field', async () => rejected(await upload(wav, 'a.wav', 'other'), 400));
test('rejects a non-multipart body', async () =>
  rejected(await fetch(url, { method: 'POST', body: 'hi' }), 400));
test('rejects a truncated multipart body', async () =>
  rejected(
    await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'multipart/form-data; boundary=x' },
      body: '--x\r\nContent-Disposition: form-data; name="file"; filename="a"\r\n\r\nRIFF',
    }),
    400,
  ));

test('removes the partial file when the client disconnects', async () => {
  const req = http.request(url, {
    method: 'POST',
    headers: { 'content-type': 'multipart/form-data; boundary=x', 'content-length': '5000' },
  });
  req.on('error', () => {});
  req.write('--x\r\nContent-Disposition: form-data; name="file"; filename="a"\r\n\r\nRIFF');
  const until = async (count: number) => {
    for (let i = 0; i < 100 && (await readdir(dir)).length !== count; i++) await sleep(20);
    assert.equal((await readdir(dir)).length, count);
  };
  await until(1);
  req.destroy();
  await until(0);
});

test('answers 500, without hanging, when the disk write fails', async (t) => {
  t.mock.method(console, 'error', () => {});
  const broken = createServer({ uploadDir: join(dir, 'does-not-exist'), maxBytes: 1024, db });
  await new Promise<void>((ok) => broken.listen(0, '127.0.0.1', ok));
  t.after(() => broken.close());
  const form = new FormData();
  form.set('file', new Blob([new Uint8Array(wav)]), 'a.wav');
  const res = await fetch(`http://127.0.0.1:${(broken.address() as AddressInfo).port}/jobs`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(3000),
  });
  assert.equal(res.status, 500);
});
