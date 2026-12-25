-- Scope custom categories to households instead of individual users
ALTER TABLE categories
ADD COLUMN IF NOT EXISTS household_id INTEGER REFERENCES households(id) ON DELETE CASCADE;

-- Backfill existing custom categories to their creator's earliest household
UPDATE categories c
SET household_id = sub.household_id
FROM (
  SELECT DISTINCT ON (user_id) user_id, household_id
  FROM household_members
  ORDER BY user_id, joined_at ASC
) sub
WHERE c.created_by = sub.user_id
  AND c.household_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_categories_household_id
ON categories(household_id);
