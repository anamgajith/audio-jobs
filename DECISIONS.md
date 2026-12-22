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

## Known gap: a crashed worker leaves its job in `processing`
- **Reason:** recovery belongs with retries, which are out of scope for now.
- **Trade-off:** such a job is never picked up again. A fix would record when it was claimed and return stale jobs to `pending`.
