-- Allow negative amounts on expenses and expense_contributors to represent refunds
-- while still rejecting zero amounts. Idempotent for repeated migrate runs.

DO $$
DECLARE
  r RECORD;
BEGIN
  -- Drop any existing CHECK constraint on expenses referencing amount (> 0)
  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = current_schema()
      AND t.relname = 'expenses'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%amount%'
      AND c.conname <> 'expenses_amount_nonzero_check'
  LOOP
    EXECUTE format('ALTER TABLE expenses DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = current_schema()
      AND t.relname = 'expenses'
      AND c.conname = 'expenses_amount_nonzero_check'
  ) THEN
    ALTER TABLE expenses
      ADD CONSTRAINT expenses_amount_nonzero_check CHECK (amount <> 0);
  END IF;

  -- Drop any existing CHECK constraint on expense_contributors referencing amount (> 0)
  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = current_schema()
      AND t.relname = 'expense_contributors'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%amount%'
      AND c.conname <> 'expense_contributors_amount_nonzero_check'
  LOOP
    EXECUTE format('ALTER TABLE expense_contributors DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = current_schema()
      AND t.relname = 'expense_contributors'
      AND c.conname = 'expense_contributors_amount_nonzero_check'
  ) THEN
    ALTER TABLE expense_contributors
      ADD CONSTRAINT expense_contributors_amount_nonzero_check CHECK (amount <> 0);
  END IF;
END
$$;
