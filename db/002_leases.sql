-- Upgrades a table created by schema.sql. Run once. All or nothing.
BEGIN;

ALTER TABLE jobs
  ADD COLUMN attempts         integer     NOT NULL DEFAULT 0,
  ADD COLUMN lease_expires_at timestamptz;  -- NULL: nobody holds the job

ALTER TABLE jobs
  DROP CONSTRAINT jobs_status_check,
  ADD CONSTRAINT jobs_status_check
    CHECK (status IN ('pending', 'processing', 'done', 'failed'));

-- Jobs stuck by the old worker: rerunning them is harmless, so queue them again.
UPDATE jobs SET status = 'pending' WHERE status = 'processing';

COMMIT;
