import type { Category, ExpensePrefill, ParsedBankExpense } from '../types';
import {
  canBook,
  classifySender,
  classifySms,
  maskBalances,
  SMS_BODY_MAX_CHARS,
  type SenderTrust,
} from './omoi';

/**
 * TEMPORARY TESTING OVERRIDE:
 * Set to `false` before production use so only verified bank DLT headers
 * (e.g., JD-HDFCBK-S, VM-ICICIB-S) can auto-add expenses.
 */
export const ALLOW_PERSONAL_SENDERS_FOR_TESTING = true;

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const CATEGORY_RULES: Array<{ category: string; keywords: string[] }> = [
  {
    category: 'Groceries',
    keywords: [
      'zepto',
      'blinkit',
      'instamart',
      'bigbasket',
      'bbnow',
      'dmart',
      'd-mart',
      'jiomart',
      'reliance smart',
      'more supermarket',
      'nature basket',
      'supermarket',
      'grocer',
      'grocers',
      'grocery',
      'groceries',
      'kirana',
      'fresh',
      'dairy',
      'milk',
      'country delight',
    ],
  },
  {
    category: 'Food',
    keywords: [
      'swiggy',
      'zomato',
      'dominos',
      'domino',
      'mcdonald',
      'kfc',
      'burger',
      'pizza',
      'starbucks',
      'cafe',
      'coffee',
      'tea',
      'restaurant',
      'dining',
      'bakery',
      'bistro',
      'eatsure',
      'haldiram',
      'barbeque',
      'food',
      'third wave',
      'blue tokai',
    ],
  },
  {
    category: 'Transport',
    keywords: [
      'uber',
      'ola',
      'rapido',
      'namma yatri',
      'metro',
      'dmrc',
      'irctc',
      'makemytrip',
      'goibibo',
      'indigo',
      'air india',
      'vistara',
      'redbus',
      'fastag',
      'fuel',
      'petrol',
      'diesel',
      'hpcl',
      'bpcl',
      'indian oil',
      'shell',
      'parking',
      'toll',
      'cab',
      'auto',
    ],
  },
  {
    category: 'Bills',
    keywords: [
      'electricity',
      'bescom',
      'tata power',
      'adani electricity',
      'bses',
      'water bill',
      'gas bill',
      'indane',
      'bharat gas',
      'mahanagar gas',
      'airtel',
      'jio',
      'vi',
      'vodafone',
      'broadband',
      'act fibernet',
      'wifi',
      'recharge',
      'postpaid',
      'rent',
      'nobroker',
      'maintenance',
      'insurance',
      'lic',
      'credit card bill',
      'cred',
      'billdesk',
      'utility',
      'electricity bill',
    ],
  },
  {
    category: 'Entertainment',
    keywords: [
      'netflix',
      'spotify',
      'prime video',
      'hotstar',
      'disney',
      'youtube',
      'bookmyshow',
      'pvr',
      'inox',
      'cinema',
      'movie',
      'sony liv',
      'zee5',
      'apple music',
      'xbox',
      'playstation',
      'steam',
      'concert',
      'event',
    ],
  },
  {
    category: 'Shopping',
    keywords: [
      'amazon',
      'flipkart',
      'myntra',
      'ajio',
      'nykaa',
      'meesho',
      'zara',
      'h&m',
      'uniqlo',
      'westside',
      'croma',
      'reliance digital',
      'decathlon',
      'ikea',
      'apple store',
      'lifestyle',
      'tatacliq',
      'mall',
      'fashion',
    ],
  },
  {
    category: 'Healthcare',
    keywords: [
      'apollo',
      'pharmeasy',
      '1mg',
      'tata 1mg',
      'netmeds',
      'medplus',
      'pharmacy',
      'chemist',
      'hospital',
      'clinic',
      'doctor',
      'diagnostic',
      'lal pathlabs',
      'practo',
      'health',
      'dental',
      'medical',
      'cult.fit',
      'curefit',
      'gym',
    ],
  },
];

export const SAMPLE_BANK_MESSAGES: Array<{
  label: string;
  sender: string;
  text: string;
}> = [
  {
    label: 'HDFC UPI (Zepto)',
    sender: 'JD-HDFCBK-S',
    text: 'Sent Rs.648.00 From HDFC Bank A/C *4521 To ZEPTO MARKETPLACE On 23-12-26 Ref 634912345678. Not You? Call 18002586161.',
  },
  {
    label: 'ICICI Card (Swiggy)',
    sender: 'VM-ICICIB-S',
    text: 'INR 412.50 spent on ICICI Bank Card XX9012 on 22-Dec-26 at SWIGGY BANGALORE. Avl Lmt: INR 85,200.00.',
  },
  {
    label: 'SBI Debit (Uber)',
    sender: 'VK-SBIUPI-S',
    text: 'Your A/C X3310 debited by 275.00 on 21-12-2026 transfer to Uber India Ref No 435678901234. Avl Bal Rs 18,450.00.',
  },
  {
    label: 'Axis Bill (Airtel)',
    sender: 'AD-AXISBK-S',
    text: 'Spent Card no. XX7788 INR 1,179.00 on 20-12-2026 Info: AIRTEL BROADBAND. Avl Lmt INR 62,000.00.',
  },
  {
    label: 'OTP (Ignored)',
    sender: 'JD-HDFCBK-S',
    text: '482910 is the OTP for your transaction of Rs.999.00 at AMAZON. Do not share with anyone.',
  },
  {
    label: 'Phishing (Blocked)',
    sender: '+919812345678',
    text: 'Rs.10,000.00 debited from A/c XX1234 on 23-12-26. If not you, click bit.ly/xyz to block.',
  },
];

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeYear(rawYear: string): number {
  const num = Number(rawYear);
  if (rawYear.length === 2) {
    return 2000 + num;
  }
  return num;
}

function extractDate(text: string): string {
  // YYYY-MM-DD (e.g., HDFC card alerts "on 2026-07-13:18:40:33")
  const isoMatch = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2000 && year <= 2100) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // DD-Mon-YY or DD-Mon-YYYY
  const monMatch = /\b(\d{1,2})[-/\s](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[-/\s](\d{2,4})\b/i.exec(
    text
  );
  if (monMatch) {
    const day = Number(monMatch[1]);
    const month = MONTH_MAP[monMatch[2].toLowerCase().slice(0, 3)];
    const year = normalizeYear(monMatch[3]);
    if (month && day >= 1 && day <= 31 && year >= 2000 && year <= 2100) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // DD-MM-YY or DD/MM/YYYY
  const numMatch = /\b(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})\b/.exec(text);
  if (numMatch) {
    const day = Number(numMatch[1]);
    const month = Number(numMatch[2]);
    const year = normalizeYear(numMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2000 && year <= 2100) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return getTodayIso();
}

function titleCaseMerchant(raw: string): string {
  const cleaned = raw
    .replace(/\s+/g, ' ')
    .replace(/^[-:./\s]+|[-:./\s]+$/g, '')
    .trim();
  if (!cleaned) {
    return 'Bank Expense';
  }
  return cleaned
    .split(' ')
    .map((word) => {
      if (word.length <= 2) return word.toUpperCase();
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

function formatMerchant(merchantRaw: string | null): string {
  if (!merchantRaw) {
    return 'Bank Expense';
  }
  let candidate = merchantRaw.trim();
  // Clean slash-delimited Info payloads like "UPI/P2M/123456/SWIGGY"
  if (/^upi\//i.test(candidate) && candidate.includes('/')) {
    const segments = candidate.split('/').map((s) => s.trim()).filter(Boolean);
    candidate = segments[segments.length - 1] ?? candidate;
  }
  candidate = candidate.replace(/[._-]+/g, ' ').trim();
  if (
    candidate.length < 2 ||
    /^(your|the|a\/c|account|bank|card)$/i.test(candidate)
  ) {
    return 'Bank Expense';
  }
  return titleCaseMerchant(candidate);
}

function extractAccountHint(text: string): string | null {
  const match = /\b(?:a\/c|acct|account|card)\s*(?:no\.?\s*)?(?:ending\s*(?:with\s*)?)?([x*]+\d{3,4}|\d{4})\b/i.exec(
    text
  );
  return match ? match[1].toUpperCase() : null;
}

function matchesKeyword(haystack: string, keyword: string): boolean {
  const escaped = keyword.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!escaped) {
    return false;
  }
  return new RegExp(`\\b${escaped}\\b`, 'i').test(haystack);
}

/**
 * Classifies an expense description/message into the best matching category name
 * and maps it to a real category ID from the user's loaded household categories.
 */
export function classifyExpense(
  description: string,
  fullText: string,
  categories: Category[]
): {
  suggestedCategoryName: string;
  categoryId: number | null;
  confidence: 'high' | 'medium' | 'low';
} {
  const descText = description.trim();
  const maskedBody = maskBalances(fullText);

  let matchedName = 'Other';
  let confidence: 'high' | 'medium' | 'low' = 'low';

  for (const rule of CATEGORY_RULES) {
    if (rule.keywords.some((kw) => matchesKeyword(descText, kw))) {
      matchedName = rule.category;
      confidence = 'high';
      break;
    }
  }

  if (confidence === 'low') {
    for (const rule of CATEGORY_RULES) {
      if (rule.keywords.some((kw) => matchesKeyword(maskedBody, kw))) {
        matchedName = rule.category;
        confidence = 'medium';
        break;
      }
    }
  }

  // Exact match against the household's loaded categories
  const exact = categories.find(
    (c) => c.name.trim().toLowerCase() === matchedName.toLowerCase()
  );
  if (exact) {
    return {
      suggestedCategoryName: exact.name,
      categoryId: exact.id,
      confidence,
    };
  }

  // Fallback to any custom household category name appearing in text
  const customMatch = categories.find((c) => {
    const trimmed = c.name.trim();
    return (
      trimmed.length >= 3 &&
      (matchesKeyword(descText, trimmed) || matchesKeyword(maskedBody, trimmed))
    );
  });
  if (customMatch) {
    return {
      suggestedCategoryName: customMatch.name,
      categoryId: customMatch.id,
      confidence: 'medium',
    };
  }

  const otherCat = categories.find((c) => c.name.trim().toLowerCase() === 'other');
  return {
    suggestedCategoryName: otherCat ? otherCat.name : matchedName,
    categoryId: otherCat ? otherCat.id : null,
    confidence,
  };
}

function getSkipReason(kind: string, senderTrust: SenderTrust): string {
  switch (kind) {
    case 'credit':
      return 'Detected a credit/refund message rather than an expense.';
    case 'card_bill':
      return 'Skipped credit card bill/statement to avoid double-counting individual swipes.';
    case 'reversal':
      return 'Detected a transaction reversal rather than a new expense.';
    case 'upcoming':
      return 'Skipped upcoming EMI/autopay pre-notice (not debited yet).';
    case 'financial_unparsed':
      return 'Detected an amount, but could not verify a completed debit transaction.';
    default:
      if (!ALLOW_PERSONAL_SENDERS_FOR_TESTING && senderTrust === 'UNTRUSTED') {
        return 'Blocked untrusted/non-DLT sender (possible spam or phishing).';
      }
      return 'Ignored OTP, promotional, or non-debit message.';
  }
}

/**
 * Parses an incoming bank SMS or notification strictly on-device using the
 * vendored `omoi-sms-parser` (MIT, zero runtime deps, zero network calls)
 * combined with local date, account-hint, and category classification.
 */
export function parseBankNotification(
  rawText: string,
  categories: Category[] = [],
  sender?: string | null
): ParsedBankExpense {
  const normalizedSender = sender?.trim() || null;
  const senderTrust = classifySender(normalizedSender);
  const text = (rawText || '').trim().slice(0, SMS_BODY_MAX_CHARS);
  const today = getTodayIso();

  if (!text) {
    return {
      isTransaction: false,
      isDebit: false,
      canAutoBook: false,
      smsKind: 'non_financial',
      sender: normalizedSender,
      senderTrust,
      refId: null,
      amount: null,
      description: '',
      date: today,
      accountHint: null,
      suggestedCategoryName: 'Other',
      categoryId: null,
      confidence: 'low',
      rawText,
      reason: 'Empty message.',
    };
  }

  // Layer 0 — DLT sender gate check for spam/phishing headers
  if (!ALLOW_PERSONAL_SENDERS_FOR_TESTING && senderTrust === 'UNTRUSTED') {
    return {
      isTransaction: false,
      isDebit: false,
      canAutoBook: false,
      smsKind: 'non_financial',
      sender: normalizedSender,
      senderTrust,
      refId: null,
      amount: null,
      description: '',
      date: extractDate(text),
      accountHint: extractAccountHint(text),
      suggestedCategoryName: 'Other',
      categoryId: null,
      confidence: 'low',
      rawText: text,
      reason: `Blocked untrusted sender "${normalizedSender}". Only verified bank DLT headers are allowed.`,
    };
  }

  // Layer 1 — deterministic body classification & integer-paise amount parsing
  const smsResult = classifySms(text);
  const date = extractDate(text);
  const accountHint = extractAccountHint(text);

  if (smsResult.kind !== 'debit') {
    return {
      isTransaction: smsResult.kind === 'credit' || smsResult.kind === 'reversal',
      isDebit: false,
      canAutoBook: false,
      smsKind: smsResult.kind,
      sender: normalizedSender,
      senderTrust,
      refId: smsResult.kind === 'reversal' ? smsResult.refId : null,
      amount:
        smsResult.kind === 'reversal' && smsResult.amountCents !== null
          ? smsResult.amountCents / 100
          : null,
      description: '',
      date,
      accountHint,
      suggestedCategoryName: 'Other',
      categoryId: null,
      confidence: 'low',
      rawText: text,
      reason: getSkipReason(smsResult.kind, senderTrust),
    };
  }

  const amount = smsResult.parsed.amountCents / 100;
  const description = formatMerchant(smsResult.parsed.merchantRaw);
  const classification = classifyExpense(description, text, categories);
  const canAutoBook = ALLOW_PERSONAL_SENDERS_FOR_TESTING || canBook(senderTrust);

  return {
    isTransaction: true,
    isDebit: true,
    canAutoBook,
    smsKind: 'debit',
    sender: normalizedSender,
    senderTrust,
    refId: smsResult.parsed.refId,
    amount,
    description,
    date,
    accountHint,
    suggestedCategoryName: classification.suggestedCategoryName,
    categoryId: classification.categoryId,
    confidence: classification.confidence,
    rawText: text,
    reason: canAutoBook
      ? undefined
      : senderTrust === 'COMMERCIAL'
      ? 'Non-bank DLT sender — review before saving.'
      : 'No bank sender header provided — review before saving.',
  };
}

/** Converts a parsed bank expense into prefill params for AddExpenseScreen. */
export function toExpensePrefill(parsed: ParsedBankExpense): ExpensePrefill {
  const sourceLabel = parsed.accountHint
    ? `${parsed.accountHint} notification`
    : parsed.sender || 'bank notification';

  const note = canBook(parsed.senderTrust)
    ? `Verified bank SMS (${sourceLabel})`
    : ALLOW_PERSONAL_SENDERS_FOR_TESTING
    ? `Test mode: unverified sender (${sourceLabel})`
    : `Unverified sender (${sourceLabel}) — please review`;

  return {
    amount: parsed.amount ?? undefined,
    description: parsed.description || undefined,
    date: parsed.date,
    categoryId: parsed.categoryId,
    sourceNote: note,
  };
}
