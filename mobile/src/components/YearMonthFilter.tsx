import React, { useState } from 'react';
import {
  FlatList,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

export const CURRENT_YEAR = new Date().getFullYear();
export const YEAR_OPTIONS = Array.from({ length: 6 }, (_, i) =>
  String(CURRENT_YEAR - i)
);
export const MONTH_OPTIONS = [
  { value: '1', label: 'January' },
  { value: '2', label: 'February' },
  { value: '3', label: 'March' },
  { value: '4', label: 'April' },
  { value: '5', label: 'May' },
  { value: '6', label: 'June' },
  { value: '7', label: 'July' },
  { value: '8', label: 'August' },
  { value: '9', label: 'September' },
  { value: '10', label: 'October' },
  { value: '11', label: 'November' },
  { value: '12', label: 'December' },
];

export function getYearMonthDateRange(
  selectedYear: string,
  selectedMonth: string
): { startDate?: string; endDate?: string } {
  if (!selectedYear && !selectedMonth) {
    return {};
  }
  const year = Number(selectedYear || CURRENT_YEAR);
  if (selectedMonth) {
    const month = Number(selectedMonth);
    const lastDay = new Date(year, month, 0).getDate();
    const mm = String(month).padStart(2, '0');
    return {
      startDate: `${year}-${mm}-01`,
      endDate: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
    };
  }
  return {
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
  };
}

export interface YearMonthFilterProps {
  year: string;
  month: string;
  onChangeYear: (year: string) => void;
  onChangeMonth: (month: string) => void;
}

/** Static Year + Month dropdown bar backed by bottom-sheet pickers. */
export const YearMonthFilter: React.FC<YearMonthFilterProps> = ({
  year,
  month,
  onChangeYear,
  onChangeMonth,
}) => {
  const [pickerType, setPickerType] = useState<'year' | 'month' | null>(null);
  const monthLabel =
    MONTH_OPTIONS.find((m) => m.value === month)?.label || 'All Months';

  return (
    <>
      <View style={styles.filterRow}>
        <TouchableOpacity
          style={styles.filterDropdown}
          onPress={() => setPickerType('year')}
          activeOpacity={0.8}
        >
          <Text
            style={[
              styles.filterDropdownText,
              !year && styles.filterDropdownPlaceholder,
            ]}
          >
            {year || 'All Years'}
          </Text>
          <Text style={styles.filterChevron}>▾</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.filterDropdown}
          onPress={() => setPickerType('month')}
          activeOpacity={0.8}
        >
          <Text
            style={[
              styles.filterDropdownText,
              !month && styles.filterDropdownPlaceholder,
            ]}
          >
            {monthLabel}
          </Text>
          <Text style={styles.filterChevron}>▾</Text>
        </TouchableOpacity>
      </View>

      <Modal
        visible={pickerType !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setPickerType(null)}
      >
        <View style={styles.modalBackdrop}>
          <TouchableOpacity
            style={styles.modalDismissArea}
            activeOpacity={1}
            onPress={() => setPickerType(null)}
          />
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {pickerType === 'year' ? 'Select Year' : 'Select Month'}
              </Text>
              <TouchableOpacity onPress={() => setPickerType(null)}>
                <Text style={styles.modalCloseText}>Close</Text>
              </TouchableOpacity>
            </View>
            <FlatList
              data={
                pickerType === 'year'
                  ? [
                      { value: '', label: 'All Years' },
                      ...YEAR_OPTIONS.map((yr) => ({ value: yr, label: yr })),
                    ]
                  : [{ value: '', label: 'All Months' }, ...MONTH_OPTIONS]
              }
              keyExtractor={(item) => item.value || 'all'}
              renderItem={({ item }) => {
                const isSelected =
                  pickerType === 'year'
                    ? year === item.value
                    : month === item.value;
                return (
                  <TouchableOpacity
                    style={[
                      styles.modalOptionRow,
                      isSelected && styles.modalOptionRowSelected,
                    ]}
                    onPress={() => {
                      if (pickerType === 'year') {
                        onChangeYear(item.value);
                      } else {
                        onChangeMonth(item.value);
                        if (item.value && !year) {
                          onChangeYear(String(CURRENT_YEAR));
                        }
                      }
                      setPickerType(null);
                    }}
                  >
                    <Text style={styles.modalOptionText}>{item.label}</Text>
                    {isSelected ? (
                      <Text style={styles.modalCheckmark}>✓</Text>
                    ) : null}
                  </TouchableOpacity>
                );
              }}
            />
          </View>
        </View>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  filterDropdown: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 40,
  },
  filterDropdownText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0f172a',
  },
  filterDropdownPlaceholder: {
    color: '#64748b',
    fontWeight: '500',
  },
  filterChevron: {
    fontSize: 14,
    color: '#64748b',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  modalDismissArea: {
    flex: 1,
  },
  modalSheet: {
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 28,
    maxHeight: '60%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0f172a',
  },
  modalCloseText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#4f46e5',
  },
  modalOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  modalOptionRowSelected: {
    backgroundColor: '#eef2ff',
  },
  modalOptionText: {
    fontSize: 15,
    fontWeight: '500',
    color: '#0f172a',
  },
  modalCheckmark: {
    fontSize: 16,
    fontWeight: '700',
    color: '#4f46e5',
  },
});
