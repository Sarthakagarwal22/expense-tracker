import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Linking from 'expo-linking';
import {
  SAMPLE_BANK_MESSAGES,
  parseBankNotification,
  toExpensePrefill,
} from '../services/notificationParser';
import { showAlert } from '../services/dialog';
import type { Category, ExpensePrefill, ParsedBankExpense } from '../types';

export interface AutomationScreenProps {
  categories: Category[];
  onUseParsedExpense: (prefill: ExpensePrefill) => void;
  onAutoAddExpense?: (parsed: ParsedBankExpense) => Promise<number | null>;
}

/**
 * Setup & testing screen for automated bank SMS/notification expense capture:
 * - Powered by vendored `omoi-sms-parser` (MIT, zero deps, zero network calls)
 * - iOS: Apple Shortcuts Automation triggered on bank SMS -> URL scheme deep link
 * - Android: NotificationListenerService (native build) reading bank/Gmail alerts locally
 * - Live on-device parser, sender gate & category classifier tester
 */
export const AutomationScreen: React.FC<AutomationScreenProps> = ({
  categories,
  onUseParsedExpense,
  onAutoAddExpense,
}) => {
  const [sampleSender, setSampleSender] = useState<string>(
    SAMPLE_BANK_MESSAGES[0].sender
  );
  const [sampleText, setSampleText] = useState<string>(
    SAMPLE_BANK_MESSAGES[0].text
  );
  const [autoAdding, setAutoAdding] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'ios' | 'android'>(
    Platform.OS === 'ios' ? 'ios' : 'android'
  );

  const standaloneUrlTemplate = 'expensetracker://add-from-sms?sender=&text=';
  const expoGoUrlTemplate = useMemo(
    () => `${Linking.createURL('add-from-sms')}?sender=&text=`,
    []
  );

  const parsed = useMemo(
    () => parseBankNotification(sampleText, categories, sampleSender),
    [sampleText, sampleSender, categories]
  );

  const handleTestAutoAdd = async () => {
    if (!onAutoAddExpense || autoAdding) {
      return;
    }
    setAutoAdding(true);
    try {
      const expenseId = await onAutoAddExpense(parsed);
      if (expenseId !== null) {
        showAlert(
          'Auto-Added!',
          'A push notification was sent. Tap it to open the expense directly and edit it.'
        );
      }
    } catch {
      showAlert(
        'Auto-Add Failed',
        'Could not save the expense right now. Check your connection and try again.'
      );
    } finally {
      setAutoAdding(false);
    }
  };

  const handleShareTemplate = async (urlTemplate: string) => {
    try {
      await Share.share({ message: urlTemplate });
    } catch {
      // Ignore cancelled share
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom', 'left', 'right']}>
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.privacyBanner}>
          <Text style={styles.privacyTitle}>
            🔒 100% On-Device · omoi-sms-parser
          </Text>
          <Text style={styles.privacyText}>
            Uses the MIT-licensed, zero-dependency omoi-sms-parser locally on
            your phone. Verified bank DLT headers auto-add expenses and send a
            tappable push notification so you can review or edit in one tap.
          </Text>
        </View>

        <View style={styles.tabSwitch}>
          <TouchableOpacity
            style={[
              styles.tabBtn,
              activeTab === 'ios' && styles.tabBtnActive,
            ]}
            onPress={() => setActiveTab('ios')}
          >
            <Text
              style={[
                styles.tabBtnText,
                activeTab === 'ios' && styles.tabBtnTextActive,
              ]}
            >
              iOS (Shortcuts)
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.tabBtn,
              activeTab === 'android' && styles.tabBtnActive,
            ]}
            onPress={() => setActiveTab('android')}
          >
            <Text
              style={[
                styles.tabBtnText,
                activeTab === 'android' && styles.tabBtnTextActive,
              ]}
            >
              Android (Listener)
            </Text>
          </TouchableOpacity>
        </View>

        {activeTab === 'ios' ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Apple Shortcuts Automation</Text>
            <Text style={styles.cardDesc}>
              Trigger Expense Tracker automatically whenever a bank SMS arrives
              on your iPhone.
            </Text>

            <View style={styles.stepList}>
              <Text style={styles.stepItem}>
                1. Open the <Text style={styles.bold}>Shortcuts</Text> app →{' '}
                <Text style={styles.bold}>Automation</Text> → tap{' '}
                <Text style={styles.bold}>+</Text>.
              </Text>
              <Text style={styles.stepItem}>
                2. Choose <Text style={styles.bold}>Message</Text>, leave Sender
                empty, set <Text style={styles.bold}>Message Contains</Text> to{' '}
                <Text style={styles.mono}>debited</Text> (add another for{' '}
                <Text style={styles.mono}>spent</Text> /{' '}
                <Text style={styles.mono}>Rs.</Text>). Choose{' '}
                <Text style={styles.bold}>Run Immediately</Text>.
              </Text>
              <Text style={styles.stepItem}>
                3. Add action <Text style={styles.bold}>URL Encode</Text> on{' '}
                <Text style={styles.bold}>Shortcut Input</Text>.
              </Text>
              <Text style={styles.stepItem}>
                4. Add action <Text style={styles.bold}>URL</Text> using the
                template below (pass <Text style={styles.mono}>Sender</Text> for
                verified auto-add + push notification, and the URL-encoded SMS
                as <Text style={styles.mono}>text</Text>).
              </Text>
              <Text style={styles.stepItem}>
                5. Add action <Text style={styles.bold}>Open URLs</Text>. Verified
                bank SMS auto-add and send a tappable notification to edit;
                unverified senders open Add Expense for review.
              </Text>
            </View>

            <Text style={styles.fieldLabel}>Standalone App URL Scheme</Text>
            <TouchableOpacity
              style={styles.codeBox}
              onPress={() => void handleShareTemplate(standaloneUrlTemplate)}
            >
              <Text style={styles.codeText} numberOfLines={2}>
                {standaloneUrlTemplate}
              </Text>
              <Text style={styles.copyLink}>Share</Text>
            </TouchableOpacity>

            <Text style={[styles.fieldLabel, { marginTop: 10 }]}>
              Expo Go Test URL Scheme
            </Text>
            <TouchableOpacity
              style={styles.codeBox}
              onPress={() => void handleShareTemplate(expoGoUrlTemplate)}
            >
              <Text style={styles.codeText} numberOfLines={2}>
                {expoGoUrlTemplate}
              </Text>
              <Text style={styles.copyLink}>Share</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              Android NotificationListenerService
            </Text>
            <Text style={styles.cardDesc}>
              Reads incoming bank SMS, UPI, and Gmail notifications locally in
              the background on Android.
            </Text>

            <View style={styles.stepList}>
              <Text style={styles.stepItem}>
                • Native service template:{' '}
                <Text style={styles.mono}>
                  mobile/android-templates/BankNotificationListenerService.kt
                </Text>
              </Text>
              <Text style={styles.stepItem}>
                • Expo config plugin:{' '}
                <Text style={styles.mono}>
                  mobile/plugins/withBankNotificationListener.js
                </Text>{' '}
                registers{' '}
                <Text style={styles.mono}>
                  BIND_NOTIFICATION_LISTENER_SERVICE
                </Text>{' '}
                in <Text style={styles.mono}>AndroidManifest.xml</Text>.
              </Text>
              <Text style={styles.stepItem}>
                • <Text style={styles.bold}>Note for Expo Go:</Text> Custom
                Android background services require a development/production
                build (<Text style={styles.mono}>npx expo prebuild</Text> +{' '}
                <Text style={styles.mono}>npx expo run:android</Text> or EAS
                Build). Once installed, enable Expense Tracker under{' '}
                <Text style={styles.bold}>
                  Settings → Notification Access
                </Text>
                .
              </Text>
              <Text style={styles.stepItem}>
                • <Text style={styles.bold}>Google Play Note:</Text> Public Play
                Store publishing requires a prominent disclosure and permission
                justification explaining that notifications are parsed solely
                on-device to pre-fill expenses.
              </Text>
            </View>
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Test Bank Message Parser</Text>
          <Text style={styles.cardDesc}>
            Try a sample or paste any bank SMS / Gmail alert to preview
            automatic parsing and category classification.
          </Text>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.sampleRow}
          >
            {SAMPLE_BANK_MESSAGES.map((sample) => (
              <TouchableOpacity
                key={sample.label}
                style={styles.sampleChip}
                onPress={() => {
                  setSampleSender(sample.sender);
                  setSampleText(sample.text);
                }}
              >
                <Text style={styles.sampleChipText}>{sample.label}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <Text style={styles.fieldLabel}>Sender ID (DLT Header)</Text>
          <TextInput
            style={styles.senderInput}
            value={sampleSender}
            onChangeText={setSampleSender}
            placeholder="e.g. JD-HDFCBK-S (leave blank for unverified)"
            placeholderTextColor="#94a3b8"
            autoCapitalize="characters"
            autoCorrect={false}
          />

          <Text style={styles.fieldLabel}>SMS / Notification Body</Text>
          <TextInput
            style={styles.textArea}
            value={sampleText}
            onChangeText={setSampleText}
            multiline
            placeholder="Paste bank SMS or email notification here..."
            placeholderTextColor="#94a3b8"
            textAlignVertical="top"
          />

          <View
            style={[
              styles.resultBox,
              parsed.isTransaction && parsed.isDebit
                ? styles.resultBoxValid
                : styles.resultBoxIgnored,
            ]}
          >
            {parsed.isTransaction && parsed.isDebit ? (
              <>
                <View style={styles.resultRow}>
                  <Text style={styles.resultBadgeValid}>
                    {parsed.canAutoBook
                      ? parsed.senderTrust === 'BANK'
                        ? 'Verified Bank · Auto-Add'
                        : `Test Mode (${parsed.senderTrust}) · Auto-Add`
                      : `${parsed.senderTrust} · Review First`}
                  </Text>
                  <Text style={styles.confidenceText}>
                    {parsed.confidence.toUpperCase()} CONFIDENCE
                  </Text>
                </View>
                <View style={styles.parsedGrid}>
                  <View style={styles.parsedCell}>
                    <Text style={styles.parsedLabel}>Amount</Text>
                    <Text style={styles.parsedValue}>
                      ₹{parsed.amount?.toFixed(2)}
                    </Text>
                  </View>
                  <View style={styles.parsedCell}>
                    <Text style={styles.parsedLabel}>Date</Text>
                    <Text style={styles.parsedValue}>{parsed.date}</Text>
                  </View>
                  <View style={styles.parsedCell}>
                    <Text style={styles.parsedLabel}>Merchant</Text>
                    <Text style={styles.parsedValue}>{parsed.description}</Text>
                  </View>
                  <View style={styles.parsedCell}>
                    <Text style={styles.parsedLabel}>Category</Text>
                    <Text style={styles.parsedValue}>
                      {parsed.suggestedCategoryName}
                    </Text>
                  </View>
                </View>
                {parsed.accountHint || parsed.refId ? (
                  <Text style={styles.accountHint}>
                    {[
                      parsed.accountHint ? `A/C: ${parsed.accountHint}` : null,
                      parsed.refId ? `Ref: ${parsed.refId}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                ) : null}
                {parsed.canAutoBook && onAutoAddExpense ? (
                  <TouchableOpacity
                    style={[
                      styles.autoAddButton,
                      autoAdding && styles.buttonDisabled,
                    ]}
                    onPress={() => void handleTestAutoAdd()}
                    disabled={autoAdding}
                    activeOpacity={0.85}
                  >
                    {autoAdding ? (
                      <ActivityIndicator size="small" color="#ffffff" />
                    ) : (
                      <Text style={styles.applyButtonText}>
                        Auto-Add & Send Notification
                      </Text>
                    )}
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity
                  style={styles.applyButton}
                  onPress={() => onUseParsedExpense(toExpensePrefill(parsed))}
                  activeOpacity={0.85}
                >
                  <Text style={styles.applyButtonText}>
                    Open in Add Expense →
                  </Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <Text style={styles.resultBadgeIgnored}>
                  Skipped ({parsed.senderTrust === 'UNTRUSTED' ? 'UNTRUSTED' : parsed.smsKind})
                </Text>
                <Text style={styles.ignoredReason}>
                  {parsed.reason || 'Not detected as a debit expense.'}
                </Text>
              </>
            )}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  container: {
    padding: 16,
    paddingBottom: 32,
    gap: 14,
  },
  privacyBanner: {
    backgroundColor: '#f0fdf4',
    borderWidth: 1,
    borderColor: '#bbf7d0',
    borderRadius: 12,
    padding: 14,
    gap: 4,
  },
  privacyTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#166534',
  },
  privacyText: {
    fontSize: 12,
    color: '#15803d',
    lineHeight: 18,
  },
  tabSwitch: {
    flexDirection: 'row',
    backgroundColor: '#e2e8f0',
    borderRadius: 10,
    padding: 3,
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 8,
    alignItems: 'center',
  },
  tabBtnActive: {
    backgroundColor: '#ffffff',
  },
  tabBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#475569',
  },
  tabBtnTextActive: {
    color: '#4f46e5',
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 10,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0f172a',
  },
  cardDesc: {
    fontSize: 13,
    color: '#64748b',
    lineHeight: 19,
  },
  stepList: {
    gap: 8,
    marginTop: 2,
  },
  stepItem: {
    fontSize: 13,
    color: '#334155',
    lineHeight: 19,
  },
  bold: {
    fontWeight: '700',
    color: '#0f172a',
  },
  mono: {
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 12,
    color: '#4338ca',
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
    marginTop: 4,
  },
  codeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  codeText: {
    flex: 1,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 12,
    color: '#0f172a',
  },
  copyLink: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4f46e5',
  },
  sampleRow: {
    gap: 8,
    paddingVertical: 4,
  },
  sampleChip: {
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  sampleChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
  },
  senderInput: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    color: '#0f172a',
    backgroundColor: '#f8fafc',
  },
  textArea: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    padding: 12,
    minHeight: 84,
    fontSize: 13,
    color: '#0f172a',
    backgroundColor: '#f8fafc',
  },
  resultBox: {
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    gap: 8,
  },
  resultBoxValid: {
    backgroundColor: '#eef2ff',
    borderColor: '#c7d2fe',
  },
  resultBoxIgnored: {
    backgroundColor: '#f8fafc',
    borderColor: '#e2e8f0',
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  resultBadgeValid: {
    fontSize: 12,
    fontWeight: '700',
    color: '#3730a3',
  },
  resultBadgeIgnored: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748b',
  },
  confidenceText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#4f46e5',
  },
  parsedGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  parsedCell: {
    width: '48%',
    backgroundColor: '#ffffff',
    borderRadius: 8,
    padding: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  parsedLabel: {
    fontSize: 11,
    color: '#64748b',
  },
  parsedValue: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0f172a',
    marginTop: 2,
  },
  accountHint: {
    fontSize: 12,
    color: '#475569',
  },
  ignoredReason: {
    fontSize: 13,
    color: '#475569',
  },
  autoAddButton: {
    backgroundColor: '#16a34a',
    borderRadius: 8,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 2,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  applyButton: {
    backgroundColor: '#4f46e5',
    borderRadius: 8,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 2,
  },
  applyButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
});
