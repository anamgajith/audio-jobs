import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import busboy from 'busboy';
import { detectAudio, HEADER_BYTES } from './audio.ts';
import { createPool } from './db.ts';

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type Db = { query(sql: string, values: unknown[]): Promise<{ rows: unknown[] }> };
type Options = { uploadDir: string; maxBytes: number; db: Db };

// Streams the "file" part to a temporary .part file, so memory use stays flat.
async function receive(req: http.IncomingMessage, { uploadDir, maxBytes }: Options) {
  let parser: busboy.Busboy;
  try {
    parser = busboy({ headers: req.headers, limits: { files: 1, fileSize: maxBytes } });
  } catch {
    throw new HttpError(400, 'expected multipart/form-data');
  }

  const tmp = join(uploadDir, `${randomUUID()}.part`); // our name, not the client's
  let saving: Promise<{ truncated: boolean }> | undefined;
  let diskError: unknown;

  parser.on('file', (field, file) => {
    if (field !== 'file') return void file.resume(); // drain and ignore
    saving = pipeline(file, createWriteStream(tmp, { flags: 'wx' })).then(
      () => ({ truncated: file.truncated === true }),
      (err) => {
        // A broken upload also fails this stream. Only OS errors (which have a
        // syscall) are our fault; the rest are reported by the parser as 400.
        if (err.syscall) {
          diskError = err;
          parser.destroy(err);
        }
        return { truncated: false };
      },
    );
  });

  try {
    await pipeline(req, parser).catch(() => {
      throw new HttpError(400, 'malformed or incomplete upload');
    });
    if (!saving) throw new HttpError(400, 'missing "file" field');
    const { truncated } = await saving;
    if (diskError) throw diskError;
    if (truncated) throw new HttpError(413, `file is larger than ${maxBytes} bytes`);
    return tmp;
  } catch (err) {
    await saving; // let the write stream close before deleting
    await rm(tmp, { force: true });
    throw diskError ?? err;
  }
}

async function readHeader(path: string) {
  const handle = await open(path);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEADER_BYTES), 0, HEADER_BYTES, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function saveUpload(req: http.IncomingMessage, options: Options) {
  const tmp = await receive(req, options);
  try {
    const type = detectAudio(await readHeader(tmp));
    if (!type) throw new HttpError(415, 'only WAV, MP3, OGG and FLAC audio is accepted');
    const name = `${randomUUID()}.${type}`;
    await rename(tmp, join(options.uploadDir, name));
    return name;
  } finally {
    await rm(tmp, { force: true }); // no-op after a successful rename
  }
}

// The file is already saved, so a row never points at a missing file.
async function createJob(name: string, { db, uploadDir }: Options) {
  try {
    const { rows } = await db.query(
      'INSERT INTO jobs (file_path) VALUES ($1) RETURNING id, status',
      [name],
    );
    return rows[0] as { id: string; status: string };
  } catch (err) {
    // Best effort: if this fails too, still report the original error.
    await rm(join(uploadDir, name), { force: true }).catch(console.error);
    throw err;
  }
}

export function createServer(options: Options) {
  return http.createServer(async (req, res) => {
    const send = (status: number, body: object) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.method !== 'POST' || req.url !== '/jobs') throw new HttpError(404, 'not found');
      const name = await saveUpload(req, options);
      send(201, await createJob(name, options));
    } catch (err) {
      req.resume(); // discard any unread body
      if (err instanceof HttpError) return send(err.status, { error: err.message });
      console.error(err);
      send(500, { error: 'internal error' });
    }
  });
}

if (import.meta.main) {
  const uploadDir = 'uploads';
  await mkdir(uploadDir, { recursive: true });
  const port = Number(process.env.PORT ?? 3000);
  const options = { uploadDir, maxBytes: 25 * 1024 * 1024, db: createPool() };
  createServer(options).listen(port, '127.0.0.1', () => {
    console.log(`listening on http://127.0.0.1:${port}`);
  });
}
