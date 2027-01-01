import React, { useMemo, useRef } from 'react';
import {
  Animated,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Expense } from '../types';
import { getCategoryBadgeColors } from '../utils/badgeColors';
import { formatSignedInr } from '../utils/formatCurrency';

export interface ExpenseCardProps {
  expense: Expense;
  onPress?: () => void;
  onLongPress?: () => void;
  onEdit?: (expense: Expense) => void;
  onDelete?: (expense: Expense) => void;
  selectable?: boolean;
  selected?: boolean;
  showContributors?: boolean;
}

const ACTION_BUTTON_WIDTH = 72;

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
  onLongPress,
  onEdit,
  onDelete,
  selectable = false,
  selected = false,
  showContributors = true,
}) => {
  const categoryColor = expense.category_color || '#64748b';
  const categoryName = expense.category_name || 'Uncategorized';
  const formattedDate = formatExpenseDate(expense.date);
  const metaText = formattedDate ? `${categoryName} • ${formattedDate}` : categoryName;
  const contributorsSummary = getContributorsSummary(expense);
  const badgeText = getCategoryBadgeText(expense.category_icon, expense.category_name);
  const numericAmount = Number(expense.amount);
  const isRefund = numericAmount < 0;
  const formattedAmount = formatSignedInr(numericAmount);

  const actionCount = selectable ? 0 : (onEdit ? 1 : 0) + (onDelete ? 1 : 0);
  const hasActions = actionCount > 0;
  const maxReveal = actionCount * ACTION_BUTTON_WIDTH;

  const translateX = useRef(new Animated.Value(0)).current;
  const isOpenRef = useRef(false);
  const dragStartOffsetRef = useRef(0);

  const animateTo = (toValue: number) => {
    isOpenRef.current = toValue < 0;
    Animated.spring(translateX, {
      toValue,
      useNativeDriver: Platform.OS !== 'web',
      bounciness: 0,
      speed: 20,
    }).start();
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gesture) => {
          if (!hasActions) return false;
          const absDx = Math.abs(gesture.dx);
          const absDy = Math.abs(gesture.dy);
          return absDx > 10 && absDx > absDy * 1.5;
        },
        onPanResponderGrant: () => {
          dragStartOffsetRef.current = isOpenRef.current ? -maxReveal : 0;
        },
        onPanResponderMove: (_evt, gesture) => {
          const next = Math.max(
            -maxReveal,
            Math.min(0, dragStartOffsetRef.current + gesture.dx)
          );
          translateX.setValue(next);
        },
        onPanResponderRelease: (_evt, gesture) => {
          const finalX = dragStartOffsetRef.current + gesture.dx;
          const shouldOpen =
            gesture.vx < -0.4 ||
            (gesture.vx <= 0.35 && finalX < -maxReveal * 0.4);
          animateTo(shouldOpen ? -maxReveal : 0);
        },
        onPanResponderTerminate: () => {
          animateTo(isOpenRef.current ? -maxReveal : 0);
        },
      }),
    [hasActions, maxReveal]
  );

  const handleCardPress = () => {
    if (isOpenRef.current) {
      animateTo(0);
      return;
    }
    onPress?.();
  };

  const handleEditPress = () => {
    animateTo(0);
    onEdit?.(expense);
  };

  const handleDeletePress = () => {
    animateTo(0);
    onDelete?.(expense);
  };

  const badgeColors = getCategoryBadgeColors(categoryColor);

  const cardInner = (
    <TouchableOpacity
      style={[
        styles.card,
        selected && styles.cardSelected,
        !hasActions && styles.cardStandalone,
      ]}
      onPress={handleCardPress}
      onLongPress={onLongPress}
      delayLongPress={320}
      disabled={!onPress && !onLongPress && !hasActions}
      activeOpacity={0.75}
      accessibilityRole={onPress ? 'button' : undefined}
    >
      {selectable ? (
        <View
          style={[
            styles.checkbox,
            selected && styles.checkboxSelected,
          ]}
        >
          {selected ? <Text style={styles.checkboxMark}>✓</Text> : null}
        </View>
      ) : null}

      <View
        style={[
          styles.iconBubble,
          {
            backgroundColor: badgeColors.backgroundColor,
            borderColor: badgeColors.borderColor,
          },
        ]}
      >
        <Text style={styles.iconText}>{badgeText}</Text>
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
        <Text style={[styles.amount, isRefund && styles.refundAmount]}>
          {formattedAmount}
        </Text>
        {isRefund ? <Text style={styles.refundTag}>Refund</Text> : null}
      </View>
    </TouchableOpacity>
  );

  if (!hasActions) {
    return cardInner;
  }

  return (
    <View style={styles.swipeContainer}>
      <View style={[styles.actionsRow, { width: maxReveal }]}>
        {onEdit ? (
          <TouchableOpacity
            style={[styles.actionBtn, styles.editActionBtn]}
            onPress={handleEditPress}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel={`Edit ${expense.description}`}
          >
            <Text style={styles.actionBtnText}>Edit</Text>
          </TouchableOpacity>
        ) : null}
        {onDelete ? (
          <TouchableOpacity
            style={[styles.actionBtn, styles.deleteActionBtn]}
            onPress={handleDeletePress}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel={`Delete ${expense.description}`}
          >
            <Text style={styles.actionBtnText}>Delete</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <Animated.View
        style={[
          styles.swipeForeground,
          { transform: [{ translateX }] },
        ]}
        {...panResponder.panHandlers}
      >
        {cardInner}
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  swipeContainer: {
    position: 'relative',
    overflow: 'hidden',
    borderRadius: 12,
    marginBottom: 10,
    backgroundColor: '#0b1120',
  },
  swipeForeground: {
    backgroundColor: 'transparent',
    ...(Platform.OS === 'web'
      ? ({ touchAction: 'pan-y', userSelect: 'none' } as Record<string, string>)
      : null),
  },
  actionsRow: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    flexDirection: 'row',
  },
  actionBtn: {
    width: ACTION_BUTTON_WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editActionBtn: {
    backgroundColor: '#60a5fa',
  },
  deleteActionBtn: {
    backgroundColor: '#dc2626',
  },
  actionBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#111827',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  cardStandalone: {
    marginBottom: 10,
  },
  cardSelected: {
    backgroundColor: '#1e1b4b',
    borderWidth: 1.5,
    borderColor: '#818cf8',
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#94a3b8',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    backgroundColor: '#111827',
  },
  checkboxSelected: {
    backgroundColor: '#818cf8',
    borderColor: '#818cf8',
  },
  checkboxMark: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 15,
  },
  iconBubble: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  iconText: {
    fontSize: 20,
    fontWeight: '700',
    color: '#0f172a',
  },
  content: {
    flex: 1,
    marginRight: 12,
  },
  description: {
    fontSize: 15,
    fontWeight: '600',
    color: '#f8fafc',
    lineHeight: 20,
    marginBottom: 3,
  },
  meta: {
    fontSize: 12,
    color: '#94a3b8',
    marginBottom: 2,
  },
  contributors: {
    fontSize: 12,
    color: '#94a3b8',
    fontWeight: '500',
  },
  amountContainer: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  amount: {
    fontSize: 16,
    fontWeight: '700',
    color: '#f8fafc',
    textAlign: 'right',
  },
  refundAmount: {
    color: '#4ade80',
  },
  refundTag: {
    fontSize: 10,
    fontWeight: '700',
    color: '#4ade80',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginTop: 2,
  },
});
