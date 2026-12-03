-- Migration: stellar_transition
-- Transition StaffPurse from BMONI card issuance to Stellar testnet accounts.
-- BMONI columns are kept nullable for backward compatibility.

-- Add Stellar public key to business (owner's Stellar account)
ALTER TABLE business ADD COLUMN IF NOT EXISTS owner_stellar_public_key TEXT;

-- Make BMONI columns nullable for Stellar transition
ALTER TABLE business ALTER COLUMN owner_bmoni_user_id DROP NOT NULL;
ALTER TABLE business ALTER COLUMN owner_wallet_id DROP NOT NULL;

-- Add Stellar public key to staff_member
ALTER TABLE staff_member ADD COLUMN IF NOT EXISTS stellar_public_key TEXT;

-- Add Stellar transaction hash to transaction_cache (alongside bmoni_transaction_id)
ALTER TABLE transaction_cache ADD COLUMN IF NOT EXISTS stellar_transaction_hash TEXT;

-- Make bmoni_transaction_id nullable (new Stellar transactions won't have one)
ALTER TABLE transaction_cache ALTER COLUMN bmoni_transaction_id DROP NOT NULL;

-- Add Stellar account ID to card_assignment (the account being monitored)
ALTER TABLE card_assignment ADD COLUMN IF NOT EXISTS stellar_account_id TEXT;

-- Make bmoni_card_id nullable (new assignments use stellar_account_id)
ALTER TABLE card_assignment ALTER COLUMN bmoni_card_id DROP NOT NULL;

-- Add unique constraint on stellar_transaction_hash
CREATE UNIQUE INDEX IF NOT EXISTS idx_transaction_cache_stellar_hash
    ON transaction_cache (stellar_transaction_hash);

-- Add index on stellar_public_key for sync lookups
CREATE INDEX IF NOT EXISTS idx_staff_member_stellar_key
    ON staff_member (stellar_public_key)
    WHERE stellar_public_key IS NOT NULL;