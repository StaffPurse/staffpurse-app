-- Migration: anchored_batches
-- Created at: 2026-09-14

-- This table already exists in the hosted project. It was applied there from a
-- migration that was never committed, so local history had a gap at this
-- timestamp and the dashboard had nothing to recreate it from. The shape below is
-- taken from the project's generated types, so this file makes local history
-- match production instead of introducing a second, competing table.
CREATE TABLE IF NOT EXISTS anchored_batches (
    batch_date DATE PRIMARY KEY,
    root_hash TEXT NOT NULL,
    total_records INTEGER NOT NULL,
    stellar_transaction_hash TEXT NOT NULL,
    anchored_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE anchored_batches ENABLE ROW LEVEL SECURITY;

-- The verification dashboard is public and read-only over anchored batches.
DROP POLICY IF EXISTS "public read of anchored batches" ON anchored_batches;
CREATE POLICY "public read of anchored batches"
    ON anchored_batches
    FOR SELECT
    USING (true);
