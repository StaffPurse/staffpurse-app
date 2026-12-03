-- Migration: dead_letter_columns
-- Created at: 2026-12-03

-- dead_letter was created with only id, payload, error_message, created_at and
-- processed_at, but _shared/dead_letter.ts inserts batch_date, root_hash,
-- record_count, error_stack and retry_attempts. Every insert failed on the
-- unknown columns, so a permanently failed anchoring run left nothing behind.
ALTER TABLE dead_letter
    ADD COLUMN IF NOT EXISTS batch_date DATE,
    ADD COLUMN IF NOT EXISTS root_hash TEXT,
    ADD COLUMN IF NOT EXISTS record_count INTEGER,
    ADD COLUMN IF NOT EXISTS error_stack TEXT,
    ADD COLUMN IF NOT EXISTS retry_attempts INTEGER;
