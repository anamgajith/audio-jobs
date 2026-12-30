# Decisions

## Job id is a Postgres `uuid`
- **Reason:** clients see the id; a random one can't be guessed by counting and doesn't reveal job volume.
- **Trade-off:** 16 bytes instead of 8 for bigint, random values index less efficiently, and it is harder to read. It is not a substitute for auth.

## Job status is `text` with a `CHECK` constraint
- **Reason:** the database rejects invalid values, and the allowed list is expected to change (`done`, `failed`).
- **Rejected:** an enum, because removing a value means recreating the type.
- **Trade-off:** replacing the constraint checks every existing row under a table lock, and other tables would have to repeat the rule.

## File type comes from the file's first bytes
- **Reason:** `Content-Type` and the filename are written by the client.
- **Trade-off:** it proves only that the header looks like audio, not that the file decodes. M4A is left out because its header is shared with video.

## Uploads stream to a `.part` file, then get renamed
- **Reason:** memory use stays flat, and a final name only ever points to a complete, checked file. The name is our own UUID.
- **Trade-off:** rejected files are written to disk before being deleted, and a crash mid-upload leaves a `.part` file behind.

## Node `http` + `busboy`, no web framework
- **Reason:** there is one route.
- **Trade-off:** routing and error handling are by hand; revisit at around five routes or when auth arrives.

## Save the file first, then insert the row; delete the file if the insert fails
- **Reason:** a worker can claim a row as soon as it exists, so a row must never point at a missing file. The file system and Postgres cannot share a transaction.
- **Trade-off:** a crash between the two steps leaves an orphan file (harmless, could be swept later). If the connection drops after Postgres commits, we delete the file of a row that does exist, so workers must treat a missing file as a failed job.

## Claim jobs with one `UPDATE` using `FOR UPDATE SKIP LOCKED`
- **Problem:** `SELECT` then `UPDATE` let two workers take the same job (1955 of 2000 printed twice). One statement without the row lock still duplicated.
- **Reason:** the lock is taken as the row is picked, and other workers skip locked rows instead of waiting.
- **Rejected:** plain `FOR UPDATE`, which makes every worker queue behind the same row.
- **Trade-off:** order is only roughly oldest-first under concurrency. Postgres-specific syntax.

## A claim is a lease, timed by the database
- **Reason:** a crashed worker cannot report that it crashed, so the claim has to run out by itself. One clock both sets and checks the deadline, so workers' clocks do not matter.
- **Rejected:** holding a transaction open while processing, which ties up a connection for the whole job.
- **Trade-off:** it cannot tell a dead worker from a stalled one, and a dead worker's job waits up to 30 seconds.

## 30-second lease, renewed every 10 seconds
- **Reason:** one missed renewal still leaves time for the next. A job may run longer than the lease.
- **Trade-off:** a shorter lease recovers faster but takes jobs from stalled workers more often.

## Three attempts, counted when the job is claimed
- **Reason:** a dead worker cannot count its own failure. The claim query refuses a fourth attempt.
- **Trade-off:** a crash that was not the job's fault still uses up an attempt.

## The next worker marks dead jobs `failed`
- **Rejected:** a separate cleanup process. It would work with every worker down or busy, but it is one more thing to run.
- **Trade-off:** with no free worker, a dead job stays `processing`. I would add the cleanup if users had to be told about failures promptly.

## Each claim gets a new `claim_id`, required to renew or save
- **Reason:** it identifies the claim, not the worker, so an old attempt is refused even if the same process made both.
- **Rejected:** a worker name (the same for both attempts), and the attempt number (would repeat if it were ever reset). "First to finish wins", because a single owner is easier to reason about.
- **Trade-off:** a finished result from a replaced worker is thrown away.

## A refused renewal stops the work; a failed one does not
- **Reason:** "not yours" means the result would be refused anyway. An error only means the question was not answered.
- **Trade-off:** the worker finds out at its next renewal, up to 10 seconds late. Real transcription would need to accept the same stop signal.

## Schema changes are numbered SQL files run by hand
- **Reason:** two changes do not justify a migration tool.
- **Trade-off:** nothing records which files have been applied.
