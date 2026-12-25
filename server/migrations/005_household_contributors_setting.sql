-- Add per-household setting to enable or disable expense contributors tracking
ALTER TABLE households
ADD COLUMN IF NOT EXISTS enable_contributors BOOLEAN NOT NULL DEFAULT TRUE;
