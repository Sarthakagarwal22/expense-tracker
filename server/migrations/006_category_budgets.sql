-- Recurring monthly budget per (household, category)
CREATE TABLE IF NOT EXISTS category_budgets (
  id SERIAL PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  amount DECIMAL(12, 2) NOT NULL CHECK (amount > 0),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW(),
  UNIQUE (household_id, category_id)
);

CREATE INDEX IF NOT EXISTS idx_category_budgets_household_id
  ON category_budgets (household_id);
