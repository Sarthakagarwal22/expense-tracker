-- Add shareable invite codes to households for joining existing households
ALTER TABLE households
ADD COLUMN IF NOT EXISTS invite_code VARCHAR(16) UNIQUE;

-- Backfill any existing households that do not yet have an invite code
UPDATE households
SET invite_code = UPPER(SUBSTR(MD5(RANDOM()::text || id::text || clock_timestamp()::text), 1, 8))
WHERE invite_code IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_households_invite_code
ON households(invite_code)
WHERE invite_code IS NOT NULL;
