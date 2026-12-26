-- Revocable, scoped tokens for server-backed SMS automation (e.g. iOS Shortcuts when locked).
-- Only SHA-256 hashes are stored; raw tokens are returned once at creation time.
CREATE TABLE IF NOT EXISTS automation_tokens (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  token_hash VARCHAR(64) NOT NULL UNIQUE,
  token_prefix VARCHAR(24) NOT NULL,
  label VARCHAR(100) NOT NULL DEFAULT 'iOS Shortcut',
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_automation_tokens_user_id
  ON automation_tokens(user_id);

-- Optional SMS/bank reference ID for idempotent duplicate protection
ALTER TABLE expenses
  ADD COLUMN IF NOT EXISTS source_ref VARCHAR(64);

CREATE UNIQUE INDEX IF NOT EXISTS idx_expenses_household_source_ref
  ON expenses(household_id, source_ref)
  WHERE source_ref IS NOT NULL;
