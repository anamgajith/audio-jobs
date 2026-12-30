# audio-jobs

A small audio job runner in TypeScript, Node.js and Postgres. An HTTP endpoint accepts an audio upload and queues a job; workers claim jobs, and a job whose worker dies is picked up again. The processing itself is a pretend delay: there is no transcription yet.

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
# first time only, in this order
docker compose exec db psql -U jobs -d jobs -v ON_ERROR_STOP=1 -f /db/schema.sql
docker compose exec db psql -U jobs -d jobs -v ON_ERROR_STOP=1 -f /db/002_leases.sql
docker compose exec db psql -U jobs -d jobs -v ON_ERROR_STOP=1 -f /db/003_results.sql
npm start          # API on http://127.0.0.1:3000
npm run worker     # in another terminal; start as many as you like
```

**Already have the database from an earlier version?** Stop the workers, then run only the `002` and `003` lines, once each. `002` puts jobs stuck in `processing` back in the queue. If `/db` looks empty inside the container, copy a file in with `docker compose cp db/<file> db:/tmp/<file>` and run it from `/tmp`.

Upload a file (WAV, MP3, OGG or FLAC, up to 25 MB). In PowerShell, type `curl.exe` instead of `curl`.

```sh
curl -F "file=@path/to/audio.wav" http://127.0.0.1:3000/jobs
# 201 {"id":"<uuid>","status":"pending"}
```

The worker prints `processing <id>` and, after 5 seconds of pretend work, `done <id>`. Set the `WORK_MS` environment variable to change the delay.

## Check it

```sh
npm run typecheck
npm test           # needs the database running
```

## How a job moves

```
pending --claim--> processing --finish--> done
                    |      ^
                    |      +-- lease expired, under 3 attempts: claimed again
                    +--------- lease expired, 3 attempts used: failed
```

A claim gives the worker a 30-second lease, timed by the database's clock, and a new `claim_id`. A busy worker renews the lease every 10 seconds. Only the latest `claim_id` can renew or save.

## What the tests show

| Behaviour | Test |
|---|---|
| Two workers never claim the same pending job | [claim](test/claim.test.ts) |
| A job is claimed again once its lease expires, and never by two workers | [lease](test/lease.test.ts) |
| No fourth attempt; the job is marked `failed` | [attempts](test/attempts.test.ts) |
| A worker that lost its claim cannot save over the new owner | [finish](test/finish.test.ts) |
| Renewal keeps a job that outlasts its lease; a refused renewal stops the work | [renew](test/renew.test.ts) |
| Upgrading the old table keeps its rows | [migrate](test/migrate.test.ts) |

Most tests expire a lease by editing the row instead of waiting. Checked once by hand with real processes: a worker was killed 3 seconds into a job, and a second worker picked it up about 30 seconds after the claim and finished it on attempt 2.

The first version selected a job and then updated it, and with two real workers 1955 of 2000 jobs were printed by both. That is why the claim is one `UPDATE` with `FOR UPDATE SKIP LOCKED`.

Design choices and their trade-offs are in [DECISIONS.md](DECISIONS.md).

## Status: in progress

**Not done yet**
- Transcription, and decoding the audio to check it is real
- Cleanup of orphaned files

**Known limits**
- A job can be processed more than once (a worker that stalls and one that replaces it may both do the work). Only one result is saved, but real side effects would need their own protection.
- A dead job is marked `failed` only when some worker is running and looking for work.
- File type is checked from the first bytes only. There is no auth, UI or deployment.
