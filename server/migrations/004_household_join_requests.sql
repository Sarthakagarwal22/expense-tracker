-- Add admin approval workflow for joining households via invite code
CREATE TABLE IF NOT EXISTS household_join_requests (
  id SERIAL PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  reviewed_at TIMESTAMP
);

-- Allow only one pending request per (household, user), while permitting re-requests after rejection
CREATE UNIQUE INDEX IF NOT EXISTS idx_join_requests_pending_unique
ON household_join_requests(household_id, user_id)
WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_join_requests_household_status
ON household_join_requests(household_id, status);

CREATE INDEX IF NOT EXISTS idx_join_requests_user_id
ON household_join_requests(user_id);
