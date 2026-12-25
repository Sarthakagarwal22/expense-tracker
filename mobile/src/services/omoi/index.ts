/**
 * omoi-sms-parser (vendored, MIT License © 2026 Abhiraj Sinha)
 * Pure on-device Indian bank/UPI SMS parser. Zero runtime dependencies, zero I/O.
 *
 * Source: https://github.com/abhirajsinha/omoi-sms-parser
 * Note: Test-only `corpus.ts` is omitted from the mobile bundle.
 */

// Layer 0 — the sender gate.
export {
  classifySender,
  canBook,
  BANK_HEADER_FAMILIES,
  type SenderTrust,
} from './sender';

// Layer 1 — the deterministic body grammar.
export {
  classifySms,
  parseDebitSms,
  toPaise,
  maskBalances,
  AMOUNT_CAP_CENTS,
  SMS_BODY_MAX_CHARS,
  type SmsClass,
  type ParsedDebit,
  type CardBill,
} from './parser';
