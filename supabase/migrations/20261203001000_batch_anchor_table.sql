-- Migration: batch_anchor_table
-- Created at: 2026-12-03

-- One row per anchored daily batch. Without this there is nowhere to read a
-- batch's root, record count or transaction hash from, which is why the
-- dashboard had to hardcode its counters.
CREATE TABLE IF NOT EXISTS batch_anchor (
    batch_date DATE PRIMARY KEY,
    merkle_root TEXT NOT NULL,
    record_count INTEGER NOT NULL,
    transaction_hash TEXT,
    anchored_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE batch_anchor ENABLE ROW LEVEL SECURITY;

-- The verification dashboard is public and read-only over anchored batches.
DROP POLICY IF EXISTS "public read of anchored batches" ON batch_anchor;
CREATE POLICY "public read of anchored batches"
    ON batch_anchor
    FOR SELECT
    USING (true);
