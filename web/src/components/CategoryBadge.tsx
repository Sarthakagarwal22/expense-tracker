export interface CategoryBadgeProps {
  name?: string | null;
  color?: string | null;
  icon?: string | null;
}

/** Displays a category badge with a tinted background, icon emoji, and label. */
export function CategoryBadge({ name, color, icon }: CategoryBadgeProps) {
  const safeColor = color || '#64748b';
  const safeIcon = icon || '📦';
  const safeName = name || 'Uncategorized';

  return (
    <span
      className="category-badge"
      style={{
        backgroundColor: `${safeColor}18`,
        color: safeColor,
      }}
    >
      <span aria-hidden="true">{safeIcon}</span>
      <span>{safeName}</span>
    </span>
  );
}
