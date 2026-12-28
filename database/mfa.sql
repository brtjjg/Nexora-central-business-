-- Run once in the Supabase SQL editor
CREATE TABLE IF NOT EXISTS mfa_secrets (
    email TEXT PRIMARY KEY,
    secret TEXT NOT NULL,
    confirmed BOOLEAN NOT NULL DEFAULT FALSE,
    last_step BIGINT NOT NULL DEFAULT 0
);
ALTER TABLE mfa_secrets ENABLE ROW LEVEL SECURITY; -- only the backend's service key can read it
