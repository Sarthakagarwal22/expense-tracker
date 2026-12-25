import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Expense } from '../types';

export interface ExpenseCardProps {
  expense: Expense;
  onPress?: () => void;
  showContributors?: boolean;
}

const ICON_FALLBACK_MAP: Record<string, string> = {
  utensils: '🍽️',
  food: '🍽️',
  groceries: '🛒',
  'shopping-cart': '🛒',
  shopping: '🛍️',
  car: '🚗',
  transport: '🚌',
  home: '🏠',
  housing: '🏠',
  utilities: '💡',
  bolt: '⚡',
  entertainment: '🎬',
  film: '🎬',
  health: '🏥',
  heart: '❤️',
  travel: '✈️',
  plane: '✈️',
  coffee: '☕',
  tag: '🏷️',
};

function getCategoryBadgeText(icon?: string | null, categoryName?: string | null): string {
  const trimmedIcon = icon?.trim();
  if (trimmedIcon) {
    const mapped = ICON_FALLBACK_MAP[trimmedIcon.toLowerCase()];
    if (mapped) {
      return mapped;
    }
    // Render emoji/symbol directly; otherwise use the first letter of the category/icon name.
    if (/[^\u0000-\u007F]/.test(trimmedIcon) || trimmedIcon.length <= 2) {
      return trimmedIcon;
    }
  }

  const label = categoryName?.trim() || trimmedIcon || 'Expense';
  return label.charAt(0).toUpperCase();
}

function formatExpenseDate(dateValue: string): string {
  if (!dateValue) {
    return '';
  }

  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue.trim());
  const parsed = dateOnlyMatch
    ? new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]))
    : new Date(dateValue);

  if (Number.isNaN(parsed.getTime())) {
    return dateValue;
  }

  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function getContributorsSummary(expense: Expense): string {
  const contributors = expense.contributors ?? [];

  if (contributors.length === 0) {
    return expense.created_by_name ? `Paid by ${expense.created_by_name}` : 'No contributors';
  }

  if (contributors.length === 1) {
    const contributor = contributors[0];
    return contributor.name || contributor.email || '1 contributor';
  }

  return `${contributors.length} contributors`;
}

export const ExpenseCard: React.FC<ExpenseCardProps> = ({
  expense,
  onPress,
  showContributors = true,
}) => {
  const categoryColor = expense.category_color || '#64748b';
  const categoryName = expense.category_name || 'Uncategorized';
  const formattedDate = formatExpenseDate(expense.date);
  const metaText = formattedDate ? `${categoryName} • ${formattedDate}` : categoryName;
  const contributorsSummary = getContributorsSummary(expense);
  const badgeText = getCategoryBadgeText(expense.category_icon, expense.category_name);
  const formattedAmount = `₹${Number(expense.amount).toFixed(2)}`;

  return (
    <TouchableOpacity
      style={styles.card}
      onPress={onPress}
      disabled={!onPress}
      activeOpacity={0.75}
      accessibilityRole={onPress ? 'button' : undefined}
    >
      <View
        style={[
          styles.iconBubble,
          {
            backgroundColor: `${categoryColor}20`,
            borderColor: `${categoryColor}40`,
          },
        ]}
      >
        <Text style={[styles.iconText, { color: categoryColor }]}>{badgeText}</Text>
      </View>

      <View style={styles.content}>
        <Text style={styles.description} numberOfLines={2} ellipsizeMode="tail">
          {expense.description}
        </Text>
        <Text style={styles.meta} numberOfLines={1} ellipsizeMode="tail">
          {metaText}
        </Text>
        {expense.created_by_name ? (
          <Text style={styles.contributors} numberOfLines={1} ellipsizeMode="tail">
            Added by {expense.created_by_name}
          </Text>
        ) : null}
        {showContributors ? (
          <Text style={styles.contributors} numberOfLines={1} ellipsizeMode="tail">
            {contributorsSummary}
          </Text>
        ) : null}
      </View>

      <View style={styles.amountContainer}>
        <Text style={styles.amount}>{formattedAmount}</Text>
      </View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 10,
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  iconBubble: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  iconText: {
    fontSize: 18,
    fontWeight: '700',
  },
  content: {
    flex: 1,
    marginRight: 12,
  },
  description: {
    fontSize: 15,
    fontWeight: '600',
    color: '#0f172a',
    lineHeight: 20,
    marginBottom: 3,
  },
  meta: {
    fontSize: 12,
    color: '#64748b',
    marginBottom: 2,
  },
  contributors: {
    fontSize: 12,
    color: '#475569',
    fontWeight: '500',
  },
  amountContainer: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  amount: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0f172a',
    textAlign: 'right',
  },
});
