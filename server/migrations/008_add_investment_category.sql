-- Add default global category 'Investment' idempotently
INSERT INTO categories (name, color, icon, household_id, created_by)
SELECT 'Investment', '#eab308', '📈', NULL::INTEGER, NULL::INTEGER
WHERE NOT EXISTS (
  SELECT 1
  FROM categories
  WHERE LOWER(name) = 'investment'
    AND household_id IS NULL
    AND created_by IS NULL
);
