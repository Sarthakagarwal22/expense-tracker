"use strict";
/**
 * LAYER 0 — the sender gate. PURE. The FIRST thing that runs, before any body
 * grammar, because the body is not always enough:
 *
 *   "Rs.10,000.00 debited from A/c XX1234. If not you, click bit.ly/xyz"
 *
 * That parses as a textbook debit, and it is phishing. NO regex over the body
 * can ever tell it from a real bank alert — SMS phishing copies real alerts
 * verbatim, on purpose. Only WHO SENT IT can. So the sender decides what a
 * message is *allowed to do*, and the body only decides *what it is*.
 *
 * Indian A2P SMS is DLT-registered (TRAI): the header the phone shows is
 * `[operator+circle]-[REGISTERED HEADER]-[category]`, e.g. `VM-HDFCBK-S`.
 *   - The 2-char prefix is a delivery route. NEVER match on it.
 *   - The header (3–9 alnum) is the sender's registered identity.
 *   - The suffix (TCCCPR 2025) is stamped by the TELCO, not the sender:
 *     T=transactional, S=service, P=promotional, G=government.
 *
 * Three tiers, and the ranking IS the design (docs/PAYMENT-MESSAGE-CORPUS.md §D1
 * — "don't dedupe as equals, establish a booking hierarchy"):
 *
 *   BANK ......... a DLT header in a known bank/issuer family. The ONLY tier
 *                  that may ever create an expense.
 *   COMMERCIAL ... a valid DLT header that is not a bank — wallets, gateways,
 *                  merchants, and every bank we have never seen. Structurally
 *                  ENRICHMENT-ONLY: it can match and enrich a booked row, it can
 *                  never create one. This is what kills the wallet-vs-bank double
 *                  count BY CONSTRUCTION rather than by a fragile time window, and
 *                  it makes an unknown bank a visible MISS instead of a phantom.
 *   UNTRUSTED .... a bare phone number (the phishing class), a `-P` promotional
 *                  header (can never be a debit), or anything that is not a DLT
 *                  header at all. Never reaches the body layers.
 *   ABSENT ....... no sender on the wire (a pre-F1 client). It still INGESTS —
 *                  the gate cannot break clients that predate it — but it has NO
 *                  booking authority: the client would otherwise decide whether
 *                  the trust boundary runs at all by simply omitting the field,
 *                  and a phishing body posted without a sender would land in the
 *                  month total with zero human involvement. Its rows are written
 *                  at the UNVERIFIED tier: visible, needsReview, counting for
 *                  NOTHING until the user confirms (TransactionsService.ingestSms).
 *                  Delete this tier once every client sends `sender`.
 *
 * The client applies the same rules for UX (fewer wasted round-trips); THIS is
 * the trust boundary. The server never trusts the client's filtering.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.BANK_HEADER_FAMILIES = void 0;
exports.classifySender = classifySender;
exports.canBook = canBook;
/** No DLT sender is a phone number. Every SMS-phishing campaign is. */
const BARE_NUMBER = /^\+?[\d\s]{7,}$/;
/** The modern header: `VM-HDFCBK-S`, `JD-ICICIB-T`. */
const DLT_HYPHENATED = /^[A-Z]{2}-[A-Z0-9]{3,9}(?:-[STPG])?$/i;
/**
 * The legacy no-hyphen form some OEM inboxes surface (`HDFCBK`, `VMHDFCBK`).
 * UPPERCASE ONLY, deliberately: DLT headers are registered uppercase, and
 * without that rule every app name ("WhatsApp") is a valid DLT sender.
 */
const DLT_LEGACY = /^[A-Z]{2}[A-Z0-9]{4,7}$/;
/**
 * Bank/issuer header FAMILIES — a BOUNDED prefix match (see BANK_HEADER below):
 * HDFC alone registers HDFCBK, HDFCBN, HDFCCC, HDFCDC… (seed list:
 * docs/PAYMENT-MESSAGE-CORPUS.md §1.2, compiled from real inbox headers).
 *
 * ★ NO 3-CHAR STUBS. `FED` + `startsWith` promoted `VM-FEDEX-S` (a courier) to
 * BANK — inheriting booking rights AND breaking the wallet-vs-bank ranking that
 * is the only structural defense against the cross-source double count. A family
 * is the real registered prefix, long enough that a non-bank cannot wear it.
 *
 * NOTE: this list is a DATA EDIT. A bank missing from it is not a bug that
 * loses money — its messages fall to COMMERCIAL, which means "visible, never
 * booked automatically", which is the correct failure mode for bank #47.
 */
exports.BANK_HEADER_FAMILIES = [
    'HDFC',
    'PAYZAP', // HDFC's PayZapp
    'ICICI',
    'ICBANK',
    'SBI', // SBIUPI / SBIINB / SBICRD / SBIBNK
    'ATMSBI',
    'CBSSBI',
    'AXIS',
    'AXSFIN',
    'KOTAK',
    'KTKREM',
    'IDFC',
    'YESBNK',
    'YESBK',
    'INDUS',
    'PNBSMS',
    'PNBINB',
    'BOBSMS',
    'BOBTXN',
    'BOBIBK',
    'CANBNK',
    'CAANBK',
    'UNION',
    'FEDBNK',
    'FEDBK',
    'RBLBNK',
    'RBLCRD',
    'AUBANK',
    'PAYTMB', // Paytm Payments BANK — not the wallet (PAYTMW/PYTM…)
];
/**
 * The family must consume the WHOLE header, up to a short registered suffix
 * (HDFC->HDFCBK, SBI->SBIUPI, ICICI->ICICIB). `startsWith` alone let any header
 * that merely opened with a family win — the FEDEX bug above.
 */
const BANK_HEADER = new RegExp(`^(?:${exports.BANK_HEADER_FAMILIES.join('|')})[A-Z0-9]{0,3}$`);
function classifySender(sender) {
    const s = sender?.trim();
    if (!s)
        return 'ABSENT';
    // 1. The phishing class. Checked first, and it is unconditional.
    if (BARE_NUMBER.test(s))
        return 'UNTRUSTED';
    const hyphenated = DLT_HYPHENATED.test(s);
    if (!hyphenated && !DLT_LEGACY.test(s))
        return 'UNTRUSTED';
    const parts = s.toUpperCase().split('-');
    // 2. `-P` is stamped by the telco during DLT scrubbing: the sender declared
    // this traffic promotional. A promo can never be a debit, whatever it says.
    if (parts.length === 3 && parts[2] === 'P')
        return 'UNTRUSTED';
    // The header is the segment after the operator prefix; on the legacy
    // no-hyphen form, try the whole string AND the string minus the prefix.
    const headers = hyphenated ? [parts[1]] : [parts[0], parts[0].slice(2)];
    return headers.some((h) => BANK_HEADER.test(h)) ? 'BANK' : 'COMMERCIAL';
}
/**
 * BOOKING AUTHORITY — the right to put a rupee into the month total with no
 * human involvement. ONLY a verified bank/issuer sender has it.
 *
 * ABSENT is deliberately NOT included: a client that simply omits `sender` would
 * otherwise decide whether the trust boundary runs at all, and one phishing body
 * would be indistinguishable from a real debit all the way into the budget. A
 * sender-less debit still lands a row — at the UNVERIFIED tier, needing a tap.
 */
function canBook(trust) {
    return trust === 'BANK';
}
