CREATE TABLE jobs (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  status     text        NOT NULL DEFAULT 'pending'
             CONSTRAINT jobs_status_check CHECK (status IN ('pending', 'processing')),
  file_path  text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
