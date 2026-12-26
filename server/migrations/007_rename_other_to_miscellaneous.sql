-- Rename the default 'Other' category to 'Miscellaneous' while preserving its ID
-- and remove any duplicate global 'Other' row re-created by earlier seeds.
UPDATE categories
SET name = 'Miscellaneous'
WHERE name = 'Other'
  AND household_id IS NULL
  AND created_by IS NULL
  AND NOT EXISTS (
    SELECT 1
    FROM categories c2
    WHERE c2.name = 'Miscellaneous'
      AND c2.household_id IS NULL
      AND c2.created_by IS NULL
  );

-- If both 'Other' and 'Miscellaneous' exist as global defaults, remap references and drop 'Other'
WITH misc AS (
  SELECT id FROM categories
  WHERE name = 'Miscellaneous' AND household_id IS NULL AND created_by IS NULL
  ORDER BY id ASC
  LIMIT 1
)
UPDATE expenses e
SET category_id = misc.id
FROM misc, categories o
WHERE o.name = 'Other'
  AND o.household_id IS NULL
  AND o.created_by IS NULL
  AND e.category_id = o.id;

DELETE FROM categories o
WHERE o.name = 'Other'
  AND o.household_id IS NULL
  AND o.created_by IS NULL
  AND EXISTS (
    SELECT 1
    FROM categories m
    WHERE m.name = 'Miscellaneous'
      AND m.household_id IS NULL
      AND m.created_by IS NULL
  );
