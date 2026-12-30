-- Run once, after 002_leases.sql. Adds a job's result, and the claim's "slip".
BEGIN;
ALTER TABLE jobs
  ADD COLUMN result   text,
  ADD COLUMN claim_id uuid;  -- new on every claim; only its holder may finish
COMMIT;
