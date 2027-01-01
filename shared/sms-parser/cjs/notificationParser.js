"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SAMPLE_BANK_MESSAGES = exports.ALLOW_PERSONAL_SENDERS_FOR_TESTING = void 0;
exports.classifyExpense = classifyExpense;
exports.parseBankNotification = parseBankNotification;
exports.toExpensePrefill = toExpensePrefill;
const omoi_1 = require("./omoi");
/**
 * TEMPORARY TESTING OVERRIDE:
 * Set to `false` before production use so only verified bank DLT headers
 * (e.g., JD-HDFCBK-S, VM-ICICIB-S) can auto-add expenses.
 */
exports.ALLOW_PERSONAL_SENDERS_FOR_TESTING = true;
const MONTH_MAP = {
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
/**
 * High-signal curated merchant, VPA, and gateway-safe markers.
 * Distinctive brands & truncated SMS descriptors use substring matching so
 * gateway prefixes like `RAZZEPTOMARKETPLACE` or `RZPSWIGGY` match reliably.
 * Short/ambiguous tokens set `wordBoundary: true` to prevent false hits
 * (e.g., `cred` must never match `Credit Limit`).
 */
const CURATED_MERCHANTS = [
    // Curated exact/truncated transaction markers (checked first by length)
    { match: '1mg.payu@axisba', category: 'Healthcare', displayName: 'Tata 1mg' },
    { match: 'indian clearing', category: 'Investment', displayName: 'Indian Clearing Corp' },
    { match: 'blusmartmobilit', category: 'Transport', displayName: 'BluSmart' },
    { match: 'paytm-jiomobili', category: 'Bills', displayName: 'CRED Bill Pay' },
    { match: 'payzomato@hdfcb', category: 'Bills', displayName: 'CRED Bill Pay' },
    { match: 'gpaytoll@icici', category: 'Transport', displayName: 'Google Pay FASTag' },
    { match: 'zomatoindia@ic', category: 'Food', displayName: 'Zomato' },
    { match: 'artemishospita', category: 'Healthcare', displayName: 'Artemis Hospital' },
    { match: 'airindia.bdpg', category: 'Transport', displayName: 'Air India' },
    { match: 'appleservices', category: 'Entertainment', displayName: 'Apple Services' },
    { match: 'flightsmojoin', category: 'Transport', displayName: 'Flight Booking' },
    { match: 'grofersindia', category: 'Groceries', displayName: 'Blinkit (Grofers)' },
    { match: 'paytm-credit', category: 'Bills', displayName: 'Paytm Credit Card' },
    { match: 'paytm-mygate', category: 'Bills', displayName: 'MyGate Society' },
    { match: 'gpay-utility', category: 'Bills', displayName: 'Google Pay Utility' },
    { match: 'iciciprulife', category: 'Bills', displayName: 'ICICI Prudential Life' },
    { match: 'khargymkhana', category: 'Healthcare', displayName: 'Khar Gymkhana' },
    { match: 'the chemist', category: 'Healthcare', displayName: 'The Chemist' },
    { match: 'the chemis', category: 'Healthcare', displayName: 'The Chemist' },
    { match: 'artemis ho', category: 'Healthcare', displayName: 'Artemis Hospital' },
    { match: 'mgf mall m', category: 'Bills', displayName: 'MGF Mall Parking' },
    { match: 'setu.simpl', category: 'Bills', displayName: 'Simpl' },
    { match: 'starhealth', category: 'Bills', displayName: 'Star Health' },
    { match: 'trolleypop', category: 'Groceries', displayName: 'FirstClub' },
    { match: 'makemytrip', category: 'Transport', displayName: 'MakeMyTrip' },
    { match: 'mgf mall', category: 'Bills', displayName: 'MGF Mall Parking' },
    { match: 'med point', category: 'Healthcare', displayName: 'Med Point' },
    { match: 'payzomato', category: 'Bills', displayName: 'Zomato Pay (via CRED)' },
    { match: 'bigbasket', category: 'Groceries', displayName: 'BigBasket' },
    { match: 'bigbazaar', category: 'Groceries', displayName: 'Big Bazaar' },
    { match: 'instamart', category: 'Groceries', displayName: 'Swiggy Instamart' },
    { match: 'pharmeasy', category: 'Healthcare', displayName: 'PharmEasy' },
    { match: 'playstore', category: 'Entertainment', displayName: 'Google Play Store' },
    { match: 'cred.club', category: 'Bills', displayName: 'CRED' },
    { match: 'discovery', category: 'Entertainment', displayName: 'Discovery+' },
    { match: 'unacademy', category: 'Miscellaneous', displayName: 'Unacademy' },
    { match: 'angelone', category: 'Investment', displayName: 'Angel One' },
    { match: 'airindia', category: 'Transport', displayName: 'Air India' },
    { match: 'ambience', category: 'Shopping', displayName: 'Ambience Mall' },
    { match: 'blusmart', category: 'Transport', displayName: 'BluSmart' },
    { match: 'coursera', category: 'Miscellaneous', displayName: 'Coursera' },
    { match: 'flipkart', category: 'Shopping', displayName: 'Flipkart' },
    { match: 'getsimpl', category: 'Bills', displayName: 'Simpl' },
    { match: 'hdfclife', category: 'Bills', displayName: 'HDFC Life' },
    { match: 'indmoney', category: 'Investment', displayName: 'INDmoney' },
    { match: 'jiosaavn', category: 'Entertainment', displayName: 'JioSaavn' },
    { match: 'mcdonald', category: 'Food', displayName: "McDonald's" },
    { match: 'nivabupa', category: 'Bills', displayName: 'Niva Bupa Insurance' },
    { match: 'pizzahut', category: 'Food', displayName: 'Pizza Hut' },
    { match: 'tatacliq', category: 'Shopping', displayName: 'Tata CLiQ' },
    { match: 'vodafone', category: 'Bills', displayName: 'Vodafone Idea' },
    { match: 'amznlpa', category: 'Shopping', displayName: 'Amazon' },
    { match: 'artemis', category: 'Healthcare', displayName: 'Artemis Hospital' },
    { match: 'blinkit', category: 'Groceries', displayName: 'Blinkit' },
    { match: 'dominos', category: 'Food', displayName: 'Dominos' },
    { match: 'eternal', category: 'Food', displayName: 'Zomato' },
    { match: 'goibibo', category: 'Transport', displayName: 'Goibibo' },
    { match: 'hotstar', category: 'Entertainment', displayName: 'Disney+ Hotstar' },
    { match: 'jiomart', category: 'Groceries', displayName: 'JioMart' },
    { match: 'netflix', category: 'Entertainment', displayName: 'Netflix' },
    { match: 'netmeds', category: 'Healthcare', displayName: 'Netmeds' },
    { match: 'paytmqr', category: 'Bills', displayName: 'Paytm Merchant' },
    { match: 'sonyliv', category: 'Entertainment', displayName: 'SonyLIV' },
    { match: 'spotify', category: 'Entertainment', displayName: 'Spotify' },
    { match: 'tata1mg', category: 'Healthcare', displayName: 'Tata 1mg' },
    { match: 'youtube', category: 'Entertainment', displayName: 'YouTube' },
    { match: 'zerodha', category: 'Investment', displayName: 'Zerodha' },
    { match: '5paisa', category: 'Investment', displayName: '5paisa' },
    { match: 'airtel', category: 'Bills', displayName: 'Airtel' },
    { match: 'amazon', category: 'Shopping', displayName: 'Amazon' },
    { match: 'apollo', category: 'Healthcare', displayName: 'Apollo Pharmacy' },
    { match: 'eatfit', category: 'Food', displayName: 'EatFit' },
    { match: 'indigo', category: 'Transport', displayName: 'Indigo Airlines' },
    { match: 'meesho', category: 'Shopping', displayName: 'Meesho' },
    { match: 'mygate', category: 'Bills', displayName: 'MyGate' },
    { match: 'myntra', category: 'Shopping', displayName: 'Myntra' },
    { match: 'rapido', category: 'Transport', displayName: 'Rapido' },
    { match: 'redbus', category: 'Transport', displayName: 'RedBus' },
    { match: 'swiggy', category: 'Food', displayName: 'Swiggy' },
    { match: 'upstox', category: 'Investment', displayName: 'Upstox' },
    { match: 'zomato', category: 'Food', displayName: 'Zomato' },
    { match: 'bundl', category: 'Food', displayName: 'Swiggy' },
    { match: 'blink', category: 'Groceries', displayName: 'Blinkit' },
    { match: 'byjus', category: 'Miscellaneous', displayName: "Byju's" },
    { match: 'groww', category: 'Investment', displayName: 'Groww' },
    { match: 'irctc', category: 'Transport', displayName: 'IRCTC' },
    { match: 'nykaa', category: 'Shopping', displayName: 'Nykaa' },
    { match: 'simpl', category: 'Bills', displayName: 'Simpl' },
    { match: 'udemy', category: 'Miscellaneous', displayName: 'Udemy' },
    { match: 'zepto', category: 'Groceries', displayName: 'Zepto' },
    { match: 'ajio', category: 'Shopping', displayName: 'AJIO' },
    { match: 'bistro', category: 'Food', displayName: 'Bistro', wordBoundary: true },
    { match: 'apple', category: 'Entertainment', displayName: 'Apple', wordBoundary: true },
    { match: 'prime', category: 'Entertainment', displayName: 'Amazon Prime', wordBoundary: true },
    { match: 'box8', category: 'Food', displayName: 'Box8', wordBoundary: true },
    { match: 'bsnl', category: 'Bills', displayName: 'BSNL', wordBoundary: true },
    { match: 'iccl', category: 'Investment', displayName: 'Indian Clearing Corp', wordBoundary: true },
    { match: 'cred', category: 'Bills', displayName: 'CRED', wordBoundary: true },
    { match: 'uber', category: 'Transport', displayName: 'Uber', wordBoundary: true },
    { match: '1mg', category: 'Healthcare', displayName: 'Tata 1mg', wordBoundary: true },
    { match: 'atm', category: 'Miscellaneous', displayName: 'ATM Withdrawal', wordBoundary: true },
    { match: 'dlf', category: 'Bills', displayName: 'DLF', wordBoundary: true },
    { match: 'jio', category: 'Bills', displayName: 'Jio', wordBoundary: true },
    { match: 'kfc', category: 'Food', displayName: 'KFC', wordBoundary: true },
    { match: 'lic', category: 'Bills', displayName: 'LIC', wordBoundary: true },
    { match: 'ola', category: 'Transport', displayName: 'Ola', wordBoundary: true },
];
// Sort longest-first so specific markers always win over shorter prefixes
const SORTED_CURATED_MERCHANTS = [...CURATED_MERCHANTS].sort((a, b) => b.match.length - a.match.length);
const CATEGORY_RULES = [
    {
        category: 'Groceries',
        keywords: [
            'bbnow',
            'dmart',
            'd-mart',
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
            'burger',
            'pizza',
            'starbucks',
            'cafe',
            'coffee',
            'tea',
            'restaurant',
            'dining',
            'bakery',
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
            'namma yatri',
            'metro',
            'dmrc',
            'vistara',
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
            'water',
            'water bill',
            'gas',
            'gas bill',
            'indane',
            'bharat gas',
            'mahanagar gas',
            'vi',
            'broadband',
            'act fibernet',
            'wifi',
            'recharge',
            'postpaid',
            'rent',
            'nobroker',
            'maintenance',
            'insurance',
            'credit card bill',
            'billdesk',
            'utility',
        ],
    },
    {
        category: 'Entertainment',
        keywords: [
            'disney',
            'bookmyshow',
            'pvr',
            'inox',
            'cinema',
            'movie',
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
            'mall',
            'fashion',
        ],
    },
    {
        category: 'Healthcare',
        keywords: [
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
            'medplus',
            'cult.fit',
            'curefit',
            'gym',
        ],
    },
    {
        category: 'Investment',
        keywords: [
            'investment',
            'invest',
            'mutual fund',
            'sip',
            'kuvera',
            'angel one',
            'smallcase',
            'ppf',
            'nps',
            'etf',
            'stocks',
            'index fund',
        ],
    },
];
// Low-confidence UPI handle fallbacks (only checked if no merchant/rule matched)
const GENERIC_UPI_HANDLES = ['ybl', 'oksbi', 'okhdfc', 'okaxis', 'okicici', 'apl'];
exports.SAMPLE_BANK_MESSAGES = [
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
        label: 'Razorpay (Zepto)',
        sender: 'JD-HDFCBK-S',
        text: 'Rs.512.00 spent on HDFC Bank Card x1917 at RAZZEPTOMARKETPLACE on 26-12-26.',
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
function getTodayIso() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}
function normalizeYear(rawYear) {
    const num = Number(rawYear);
    if (rawYear.length === 2) {
        return 2000 + num;
    }
    return num;
}
function extractDate(text) {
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
    const monMatch = /\b(\d{1,2})[-/\s](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[-/\s](\d{2,4})\b/i.exec(text);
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
function titleCaseMerchant(raw, fallback = 'Bank Expense') {
    const cleaned = raw
        .replace(/\s+/g, ' ')
        .replace(/^[-:./\s]+|[-:./\s]+$/g, '')
        .trim();
    if (!cleaned) {
        return fallback;
    }
    return cleaned
        .split(' ')
        .map((word) => {
        if (word.length <= 2)
            return word.toUpperCase();
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
        .join(' ');
}
function formatMerchant(merchantRaw, fallback = 'Bank Expense') {
    if (!merchantRaw) {
        return fallback;
    }
    let candidate = merchantRaw.trim();
    // Clean slash-delimited Info payloads like "UPI/P2M/123456/SWIGGY"
    if (/^upi\//i.test(candidate) && candidate.includes('/')) {
        const segments = candidate.split('/').map((s) => s.trim()).filter(Boolean);
        candidate = segments[segments.length - 1] ?? candidate;
    }
    candidate = candidate.replace(/[._-]+/g, ' ').trim();
    if (candidate.length < 2 ||
        /^(your|the|a\/c|account|bank|card)$/i.test(candidate)) {
        return fallback;
    }
    return titleCaseMerchant(candidate, fallback);
}
function extractAccountHint(text) {
    const match = /\b(?:a\/c|acct|account|card)\s*(?:no\.?\s*)?(?:ending\s*(?:with\s*)?)?([x*]+\d{3,4}|\d{4})\b/i.exec(text);
    return match ? match[1].toUpperCase() : null;
}
function matchesKeyword(haystack, keyword, wordBoundary = true) {
    const normalizedHaystack = haystack.toLowerCase();
    const normalizedKeyword = keyword.trim().toLowerCase();
    if (!normalizedKeyword) {
        return false;
    }
    if (!wordBoundary) {
        return normalizedHaystack.includes(normalizedKeyword);
    }
    const escaped = normalizedKeyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}\\b`, 'i').test(normalizedHaystack);
}
function findCuratedMerchant(text) {
    for (const rule of SORTED_CURATED_MERCHANTS) {
        if (matchesKeyword(text, rule.match, Boolean(rule.wordBoundary))) {
            return rule;
        }
    }
    return null;
}
/**
 * Classifies an expense description/message into the best matching category name
 * (plus optional cleaned display name) and maps it to a real category ID from the
 * user's loaded household categories.
 */
function classifyExpense(description, fullText, categories) {
    const descText = description.trim();
    const maskedBody = (0, omoi_1.maskBalances)(fullText);
    let matchedName = 'Miscellaneous';
    let confidence = 'low';
    let displayName;
    // 1. Curated merchant/VPA match on extracted merchant (handles gateway prefixes like RAZZEPTOMARKETPLACE)
    const curatedOnDesc = findCuratedMerchant(descText);
    if (curatedOnDesc) {
        matchedName = curatedOnDesc.category;
        displayName = curatedOnDesc.displayName;
        confidence = 'high';
    }
    // 2. Curated merchant/VPA match on full masked SMS body (catches truncated VPAs like zomatoindia@ic)
    if (confidence === 'low') {
        const curatedOnBody = findCuratedMerchant(maskedBody);
        if (curatedOnBody) {
            matchedName = curatedOnBody.category;
            displayName = curatedOnBody.displayName;
            confidence = 'high';
        }
    }
    // 3. Generic keyword rules on extracted merchant
    if (confidence === 'low') {
        for (const rule of CATEGORY_RULES) {
            if (rule.keywords.some((kw) => matchesKeyword(descText, kw, true))) {
                matchedName = rule.category;
                confidence = 'high';
                break;
            }
        }
    }
    // 4. Generic keyword rules on masked SMS body
    if (confidence === 'low') {
        for (const rule of CATEGORY_RULES) {
            if (rule.keywords.some((kw) => matchesKeyword(maskedBody, kw, true))) {
                matchedName = rule.category;
                confidence = 'medium';
                break;
            }
        }
    }
    // 5. Low-confidence UPI handle fallback (only when nothing else matched)
    if (confidence === 'low') {
        if (GENERIC_UPI_HANDLES.some((h) => matchesKeyword(fullText, h, true))) {
            matchedName = 'Miscellaneous';
            confidence = 'low';
        }
    }
    // Exact match against the household's loaded categories
    const exact = categories.find((c) => c.name.trim().toLowerCase() === matchedName.toLowerCase());
    if (exact) {
        return {
            suggestedCategoryName: exact.name,
            categoryId: exact.id,
            confidence,
            displayName,
        };
    }
    // Fallback to any custom household category name appearing in text
    const customMatch = categories.find((c) => {
        const trimmed = c.name.trim();
        return (trimmed.length >= 3 &&
            (matchesKeyword(descText, trimmed, true) ||
                matchesKeyword(maskedBody, trimmed, true)));
    });
    if (customMatch) {
        return {
            suggestedCategoryName: customMatch.name,
            categoryId: customMatch.id,
            confidence: 'medium',
            displayName,
        };
    }
    const miscCat = categories.find((c) => c.name.trim().toLowerCase() === 'miscellaneous');
    return {
        suggestedCategoryName: miscCat ? miscCat.name : matchedName,
        categoryId: miscCat ? miscCat.id : null,
        confidence,
        displayName,
    };
}
function getSkipReason(kind, senderTrust) {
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
            if (!exports.ALLOW_PERSONAL_SENDERS_FOR_TESTING && senderTrust === 'UNTRUSTED') {
                return 'Blocked untrusted/non-DLT sender (possible spam or phishing).';
            }
            return 'Ignored OTP, promotional, or non-debit message.';
    }
}
/**
 * Parses an incoming bank SMS or notification strictly on-device using the
 * vendored `omoi-sms-parser` (MIT, zero runtime deps, zero network calls)
 * combined with local date, account-hint, curated merchant mapping, and
 * category classification.
 */
function parseBankNotification(rawText, categories = [], sender) {
    const normalizedSender = sender?.trim() || null;
    const senderTrust = (0, omoi_1.classifySender)(normalizedSender);
    const text = (rawText || '').trim().slice(0, omoi_1.SMS_BODY_MAX_CHARS);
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
            suggestedCategoryName: 'Miscellaneous',
            categoryId: null,
            confidence: 'low',
            rawText,
            reason: 'Empty message.',
        };
    }
    // Layer 0 — DLT sender gate check for spam/phishing headers
    if (!exports.ALLOW_PERSONAL_SENDERS_FOR_TESTING && senderTrust === 'UNTRUSTED') {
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
            suggestedCategoryName: 'Miscellaneous',
            categoryId: null,
            confidence: 'low',
            rawText: text,
            reason: `Blocked untrusted sender "${normalizedSender}". Only verified bank DLT headers are allowed.`,
        };
    }
    // Layer 1 — deterministic body classification & integer-paise amount parsing
    const smsResult = (0, omoi_1.classifySms)(text);
    const date = extractDate(text);
    const accountHint = extractAccountHint(text);
    if (smsResult.kind === 'refund') {
        const amount = -(smsResult.parsed.amountCents / 100);
        const rawDescription = formatMerchant(smsResult.parsed.merchantRaw, 'Bank Refund');
        const classification = classifyExpense(rawDescription, text, categories);
        const baseName = classification.displayName || rawDescription;
        const description = /\brefund\b/i.test(baseName)
            ? baseName
            : `${baseName} (Refund)`;
        const canAutoBook = exports.ALLOW_PERSONAL_SENDERS_FOR_TESTING || (0, omoi_1.canBook)(senderTrust);
        return {
            isTransaction: true,
            isDebit: false,
            isRefund: true,
            canAutoBook,
            smsKind: 'refund',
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
                    ? 'Non-bank DLT sender — review refund before saving.'
                    : 'No bank sender header provided — review refund before saving.',
        };
    }
    if (smsResult.kind !== 'debit') {
        return {
            isTransaction: smsResult.kind === 'credit' || smsResult.kind === 'reversal',
            isDebit: false,
            isRefund: false,
            canAutoBook: false,
            smsKind: smsResult.kind,
            sender: normalizedSender,
            senderTrust,
            refId: smsResult.kind === 'reversal' ? smsResult.refId : null,
            amount: smsResult.kind === 'reversal' && smsResult.amountCents !== null
                ? smsResult.amountCents / 100
                : null,
            description: '',
            date,
            accountHint,
            suggestedCategoryName: 'Miscellaneous',
            categoryId: null,
            confidence: 'low',
            rawText: text,
            reason: getSkipReason(smsResult.kind, senderTrust),
        };
    }
    const amount = smsResult.parsed.amountCents / 100;
    const rawDescription = formatMerchant(smsResult.parsed.merchantRaw);
    const classification = classifyExpense(rawDescription, text, categories);
    const description = classification.displayName || rawDescription;
    const canAutoBook = exports.ALLOW_PERSONAL_SENDERS_FOR_TESTING || (0, omoi_1.canBook)(senderTrust);
    return {
        isTransaction: true,
        isDebit: true,
        isRefund: false,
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
function toExpensePrefill(parsed) {
    const sourceLabel = parsed.accountHint
        ? `${parsed.accountHint} notification`
        : parsed.sender || 'bank notification';
    const note = (0, omoi_1.canBook)(parsed.senderTrust)
        ? `Verified bank SMS (${sourceLabel})`
        : exports.ALLOW_PERSONAL_SENDERS_FOR_TESTING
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
