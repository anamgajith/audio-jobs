# audio-jobs

A small audio job runner in TypeScript, Node.js and Postgres. An HTTP endpoint accepts an audio upload and queues a job; workers claim jobs without ever taking the same one twice.

```
client --POST /jobs--> API --save file--> ./uploads
                        |
                        +--INSERT 'pending'--> Postgres <--claim-- worker(s)
```

## Run it

Needs Node 24+ and Docker.

```sh
npm install
docker compose up -d --wait
docker compose exec db psql -U jobs -d jobs -f /db/schema.sql   # first time only
npm start          # API on http://127.0.0.1:3000
npm run worker     # in another terminal; start as many as you like
```

Upload a file (WAV, MP3, OGG or FLAC, up to 25 MB). In PowerShell, type `curl.exe` instead of `curl`.

```sh
curl -F "file=@path/to/audio.wav" http://127.0.0.1:3000/jobs
# 201 {"id":"<uuid>","status":"pending"}
```

## Check it

```sh
npm run typecheck
npm test           # needs the database running
```

## The interesting part

Selecting a pending job and then updating it lets two workers take the same one: with two real workers, 1955 of 2000 jobs were printed by both. The claim is now a single `UPDATE` whose subquery uses `FOR UPDATE SKIP LOCKED` ([src/worker.ts](src/worker.ts)), and [test/claim.test.ts](test/claim.test.ts) fails without it.

Design choices and their trade-offs are in [DECISIONS.md](DECISIONS.md).

## Status: in progress

**Works now**
- Upload endpoint with type and size checks
- A `pending` job row per upload; the file is removed if the insert fails
- Workers that never claim the same job twice

A claimed job is only printed; nothing processes the audio yet.

**Next**
- Recover jobs from crashed workers, and retries
- Transcription, decoding the audio to check it is real
- Cleanup of orphaned files

**Known limits:** a worker that crashes after claiming leaves its job in `processing`. File type is checked from the first bytes only. There is no auth, UI or deployment.
