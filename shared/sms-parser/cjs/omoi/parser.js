"use strict";
/**
 * Deterministic SMS classifier + debit parser. PURE — no I/O, no AI, no clock.
 *
 * The engine's money contract: `amountCents` and the transaction's existence
 * are decided HERE, by regex over integer string arithmetic, never by Claude.
 * Claude only ever enriches category/subcategory/merchant/context downstream, so
 * an AI failure can never corrupt an amount or invent a transaction.
 *
 * A FALSE POSITIVE — a phantom expense that never happened — is far worse than a
 * missed one: it corrupts every number the app shows and the user cannot see
 * that it happened. So the grammar stays NARROW, and everything it is not sure
 * about is routed, never guessed:
 *
 *   classifySms() — first match wins, and the ORDER IS THE SAFETY:
 *     1. OTP ................. an OTP quotes the exact amount AND merchant and
 *                             arrives BEFORE the real debit. Checked LITERALLY
 *                             FIRST: booking it double-counts the purchase.
 *     2. hard non-financial .. promo / coupon / cashback / declined / failed —
 *                             bodies that can never be a completed debit.
 *     3. card_bill ........... statement / total amount due. Every underlying
 *                             swipe already booked; the bill would double-count
 *                             the whole month. Parsed (total/min/due date), not
 *                             booked — Slot 3's reminders own the row type.
 *     4. reversal ............ a debit that came back. Carries its amount so the
 *                             reversal probe can flag the ORIGINAL expense.
 *     5. upcoming ............ "will be debited" / "is due on" — an EMI or SIP
 *                             pre-notice. A debit that has not happened is a
 *                             phantom by definition; the completed-debit SMS
 *                             arrives later and books normally. Decided on TENSE:
 *                             a body whose debit verb survives the removal of the
 *                             "will be …" clauses is a COMPLETED debit, whatever
 *                             vocabulary it uses ("standing instruction" appears
 *                             in both halves of the RBI e-mandate pair).
 *     6. credit .............. credited / refunded / received, no debit verb.
 *     7. debit ............... the full parse. Money actually left.
 *     8. informational ....... balance / credit-limit / reward-points AMOUNTS.
 *                             Checked AFTER the debit parse ON PURPOSE: real
 *                             debit alerts routinely carry an "Avl Bal" or an
 *                             "Available Credit Limit" line, and vetoing on the
 *                             word would drop a real transaction (a real ICICI
 *                             card debit alert does exactly this).
 *     9. financial_unparsed .. it carries an amount and the grammar cannot read
 *                             it → Layer 2 (verified AI extraction), where the
 *                             row lands needsReview and counts toward NO total
 *                             until the user confirms. Nothing is silently
 *                             dropped anymore.
 *    10. non_financial ....... no amount, nothing to book.
 *
 * The bodies are SOURCE-AGNOSTIC: Gmail ingestion comes later, so the grammar
 * must survive long, multi-paragraph, prose-wrapped bodies ("Dear Customer,
 * Greetings from HDFC Bank! ... Warm regards"), not just 160-char SMS. It does —
 * email-shaped, prose-wrapped messages are fixtures in the spec.
 *
 * To extend: widen with samples from more banks — every grammar lives in the
 * exported pattern arrays below, so adding a bank is a DATA EDIT (plus a fixture
 * row in sms-parser.spec.ts), never a rewrite. NO BANK IS ENUMERATED ANYWHERE.
 *
 * Anything that ever books an expense from a body it shouldn't gets that body
 * added to `sms-adversarial-corpus.ts` as a failing test BEFORE the fix.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.REFUND_MERCHANT_PATTERNS = exports.MERCHANT_PATTERNS = exports.REF_PATTERNS = exports.BALANCE_CLAUSE_PATTERNS = exports.AMOUNT_PATTERNS = exports.INFORMATIONAL_PATTERNS = exports.DEBIT_HINTS = exports.DEBIT_VERBS = exports.CREDIT_PATTERNS = exports.UPCOMING_PATTERNS = exports.FUTURE_DEBIT_PATTERNS = exports.FUTURE_REFUND_PATTERNS = exports.REFUND_PATTERNS = exports.REVERSAL_PATTERNS = exports.DUE_DATE_PATTERNS = exports.MIN_DUE_PATTERNS = exports.TOTAL_DUE_PATTERNS = exports.CARD_BILL_PATTERNS = exports.NON_FINANCIAL_PATTERNS = exports.OTP_PATTERNS = exports.SMS_BODY_MAX_CHARS = exports.AMOUNT_CAP_CENTS = void 0;
exports.toPaise = toPaise;
exports.maskBalances = maskBalances;
exports.classifySms = classifySms;
exports.parseDebitSms = parseDebitSms;
/**
 * ₹5,00,000 — the ceiling on ANY amount this engine will book, deterministic
 * tier included. Two reasons, and the second is not negotiable:
 *
 *   1. A single consumer SMS debit above this is far likelier to be a mis-read
 *      (a balance, a credit limit, a loan offer) than a real one.
 *   2. `Expense.amountCents` is a Postgres int4 (max ≈ ₹2.14 crore). An
 *      "Rs.5,00,00,000 debited" body used to overflow it, and the resulting
 *      non-P2002 Prisma error escaped the ingest loop and 500'd the WHOLE batch
 *      — dropping every later message while the client's watermark had already
 *      moved past them. Over the cap => `financial_unparsed`, never booked.
 */
exports.AMOUNT_CAP_CENTS = 50000000;
/** The longest body we accept / hand to Claude. Bank "SMS" arrive email-shaped
 * (paragraphs of prose); nothing legitimate is longer, and an unbounded body is
 * an unbounded prompt. Enforced by the DTO and re-sliced in AnthropicService. */
exports.SMS_BODY_MAX_CHARS = 4000;
/**
 * (1) OTP. The word alone is NOT enough — real bank alerts carry security
 * footers ("Never share your OTP, URN, CVV..."), and a real ICICI card debit
 * does exactly that. An OTP message BINDS the word to a code.
 */
exports.OTP_PATTERNS = [
    /\b\d{3,8}\s+is\s+(?:[A-Za-z0-9'-]+\s+){0,4}(?:otp|one[- ]time\s+password|verification\s+code)\b/i,
    /\b(?:otp|one[- ]time\s+password|verification\s+code)\b[^\n]{0,100}?(?:\bis\b|:)\s*\d{3,8}\b/i,
    /\b(?:use|enter)\s+(?:the\s+|your\s+|this\s+)?(?:otp|one[- ]time\s+password)\s*:?\s*\d{3,8}\b/i,
    /\botp\s+(?:is\s+)?valid\s+for\s+\d+\s*(?:min|mins|minute|minutes|sec|secs|second|seconds|hr|hrs)\b/i,
];
/**
 * (2) Hard non-financial. A body carrying any of these did not move money out,
 * whatever else it says. Marketing reuses the bank vocabulary on purpose.
 */
exports.NON_FINANCIAL_PATTERNS = [
    /\b(?:cashback|coupon|voucher|discount|pre[- ]?approved|lucky draw)\b/i,
    /\b(?:declined|failed|unsuccessful)\b/i,
    // Money that did not move: a bounced cheque/mandate, a maturing deposit.
    /\b(?:returned unpaid|dishonou?red|bounced)\b/i,
    /\b(?:fixed deposit|matures on|maturity date)\b/i,
    /(?:rs\.?|inr|₹)\s?[\d,]+(?:\.\d{1,2})?\s*(?:off|cashback)\b/i, // "Rs.100 off"
    /\b(?:flat|upto|up to|at just|starting at|only)\s+(?:rs\.?|inr|₹)/i,
    /\b(?:shop now|buy now|claim now|t&c apply|terms and conditions apply)\b/i,
    /\b(?:congratulations|you have won|you've won)\b/i,
    // Spend summaries: "spent" without a transaction. Anchored to the summary
    // markers so a real "You've spent Rs.500 at AMAZON" is NOT vetoed here.
    /\bspent\b[^\n]{0,80}\bthis\s+(?:month|week|year)\b/i,
    /\bspend\s+(?:analysis|summary|report|insights)\b/i,
    /\bin the (?:last|past)\s+\d+\s+days\b/i,
];
/** (3) Credit-card bill / statement. Counted, never booked. */
exports.CARD_BILL_PATTERNS = [
    /\bstatement\b/i,
    /\b(?:total|min(?:imum)?)\s+(?:amount\s+)?due\b/i,
    /\bbill\s+(?:has been\s+)?generated\b/i,
    // ICICI's own due-date reminder wording: "Total Payment of INR … is due. Pls
    // pay min amt of INR …". Checked BEFORE `upcoming`, whose "is due" would
    // otherwise swallow it.
    /\bmin(?:imum)?\s+amt\b/i,
];
exports.TOTAL_DUE_PATTERNS = [
    /\btotal\s+(?:amount\s+)?due\b\s*(?:is)?\s*[:\-]?\s*(?:rs\.?|inr|₹)\s?([\d,]+(?:\.\d{1,2})?)/i,
    /\bamount\s+due\b\s*(?:is)?\s*[:\-]?\s*(?:rs\.?|inr|₹)\s?([\d,]+(?:\.\d{1,2})?)/i,
    /\btotal\s+payment\s+of\s+(?:rs\.?|inr|₹)\s?([\d,]+(?:\.\d{1,2})?)/i,
];
exports.MIN_DUE_PATTERNS = [
    /\bmin(?:imum)?\s+(?:amount\s+)?due\b\s*(?:is)?\s*[:\-]?\s*(?:rs\.?|inr|₹)\s?([\d,]+(?:\.\d{1,2})?)/i,
    /\bmin(?:imum)?\s+amt\s+(?:of\s+)?(?:rs\.?|inr|₹)\s?([\d,]+(?:\.\d{1,2})?)/i,
];
exports.DUE_DATE_PATTERNS = [
    /\bdue\s*(?:date|by|on)\b\s*[:\-]?\s*(\d{1,2}[-/ ][A-Za-z0-9]{2,4}[-/ ]\d{2,4})/i,
    /\bby\s+(\d{1,2}[-/ ][A-Za-z0-9]{2,4}[-/ ]\d{2,4})/i,
];
/** (4) The debit came back. */
exports.REVERSAL_PATTERNS = [/\brevers(?:ed|al)\b/i];
/** Explicit refund markers (distinguished from salary/general credits). */
exports.REFUND_PATTERNS = [/\brefund(?:ed)?\b/i];
/** Future-tense refund promises that have not settled yet. */
exports.FUTURE_REFUND_PATTERNS = [
    /\b(?:will|would|shall)\s+be\s+(?:refunded|credited)\b/i,
    /\brefund\b[^\n]{0,80}\b(?:will|would|shall)\s+be\s+(?:processed|initiated|credited|completed)\b/i,
];
/**
 * (5) A debit that has NOT happened yet — EMI / SIP / autopay pre-notices.
 *
 * ★ TENSE decides this, never the vocabulary. "standing instruction" USED to live
 * here, which silently misclassified every COMPLETED subscription debit ("Rs.649
 * debited … towards NETFLIX standing instruction") as `upcoming` — a real miss on
 * every autopay charge. RBI mandates a pre-notice ~24h before an e-mandate debit,
 * so the pre-notice and the debit alert are the SAME amount, merchant and phrase:
 * only the verb form separates them, so only the verb form may decide.
 */
exports.FUTURE_DEBIT_PATTERNS = [
    /\b(?:will|would|shall)\s+be\s+(?:debited|deducted|auto[- ]?debited|charged)\b/i,
    /\b(?:will|would|shall)\s+(?:be\s+)?(?:auto[- ]?debit|debit|deduct)\b/i,
];
exports.UPCOMING_PATTERNS = [
    ...exports.FUTURE_DEBIT_PATTERNS,
    /\b(?:reminder|due on|is due|scheduled for)\b/i,
];
/**
 * (6) Incoming-money words. These only decide the class when NO unambiguous
 * debit verb is present — a real UPI debit often reads "Rs.100 debited from a/c
 * XX1234 and credited to swiggy@ybl", and that IS a debit.
 */
exports.CREDIT_PATTERNS = [
    /\bcredited\b/i,
    /\brefund(?:ed)?\b/i,
    /\breceived\b/i,
];
/**
 * (7) Unambiguous outflow verbs — they settle the direction of the message.
 *
 * `spent`/`sent`/`paid` are ordinary English ("Paid too much for dinner?",
 * "statement has been sent", "sent by RAHUL"), so they only count when they sit
 * ADJACENT TO THE AMOUNT, which is how the bank grammars actually read. Bare
 * `debited`/`withdrawn` are bank-only words and need no anchor.
 */
exports.DEBIT_VERBS = [
    /\bdebited\b/i,
    /\bdeducted\b/i,
    /\bwithdrawn\b/i,
    // SBI's account grammar: "Your A/C XXXXX910826 has a debit by transfer of Rs …"
    /\bdebit\s+by\s+transfer\b/i,
    // "Rs.2,500.00 spent on HDFC Bank Card x1234 at AMAZON"; "Rs.500.00 has been
    // spent on your Card XX1234 at BIGBAZAAR"; "Rs.299.00 paid to merchant@okicici"
    // — up to 3 filler words allowed between the amount and the verb.
    /(?:rs\.?|inr|₹)\s?[\d,]+(?:\.\d{1,2})?\s+(?:\w+\s+){0,3}(?:spent|paid)\b/i,
    // "Sent Rs.500.00 …", "Paid Rs.420.50 to zomato@paytm …", "Spent Rs.648.00 …"
    /\b(?:sent|paid|spent)\s+(?:rs\.?|inr|₹)/i,
    // Axis's VERB-FIRST card grammar: "Spent Card no. XX4567 INR 449.00 …". The
    // amount-anchored `spent` above cannot see it (the verb precedes the amount),
    // so every Axis swipe fell through to the AI tier. Anchored to card vocabulary
    // — bare leading "Spent" is marketing English.
    /\bspent\s+card\s+(?:no\.?|number)?\s*[Xx*\d]/i,
    // ICICI/Amex card grammar: "Card XX7788 has been used for a transaction of
    // INR 348.90". Anchored to the amount — "used" alone is far too ordinary.
    /\b(?:has been|was)\s+used\s+for\s+an?\s+(?:transaction|purchase)\s+of\s+(?:rs\.?|inr|₹)/i,
];
/**
 * Weak debit hints. Enough to mark a message as a debit ONCE the vetoes above
 * have cleared, but never enough to override a credit (SBI credit alerts say
 * "by UPI txn 123456").
 */
exports.DEBIT_HINTS = [...exports.DEBIT_VERBS, /\btxn\b/i];
/**
 * (8) Amounts that are a BALANCE or a LIMIT, not a movement. Checked only after
 * the debit parse — real debit alerts quote these lines all the time.
 */
exports.INFORMATIONAL_PATTERNS = [
    /\b(?:avl|available)\s*(?:bal|balance|lmt|limit)\b/i,
    /\bbalance\s+is\b/i,
    /\bcredit\s+limit\b/i,
    /\b(?:reward\s+points|points\s+worth|bonus\s+points)\b/i,
];
/**
 * LEFTMOST MATCH WINS across all of these; group 1 is the raw amount string.
 * (It used to be first-PATTERN-wins — see `amountAt` for the bug that shipped.)
 */
exports.AMOUNT_PATTERNS = [
    /(?:Rs\.?|INR|₹)\s?([\d,]+(?:\.\d{1,2})?)/i,
    // SBI UPI omits the currency token entirely: "A/C X1234 debited by 420.50".
    /\bdebited by\s+([\d,]+(?:\.\d{1,2})?)/i,
    // HDFC reversal omits it too: "Your UPI transaction of 50.00 has been reversed".
    /\btransaction of\s+([\d,]+(?:\.\d{1,2})?)/i,
];
/**
 * ★ BALANCE / LIMIT CLAUSES — the amounts that are NOT the transaction.
 *
 * These are EXCISED from the body (masked to spaces, so every index still lines
 * up with the original) BEFORE any amount pattern runs. Out-racing them is not
 * enough: an SBI debit writes its amount WITHOUT a currency token ("debited by
 * 35.0") while its balance line HAS one ("Avl Bal Rs 800.50"), so the
 * currency-prefixed pattern won and the shipped parser BOOKED THE BALANCE.
 * Removing them from the search space makes that class of bug impossible rather
 * than merely unlikely — and a real-format ICICI card message (txn INR
 * 348.90, Avl Credit Limit INR 61,120.44, Total Credit Limit INR 70,000.00) then
 * yields 34890 paise by construction, with only one amount left to find.
 */
exports.BALANCE_CLAUSE_PATTERNS = [
    /\b(?:avl|avbl|available|total|updated|remaining)\.?\s*(?:credit\s+)?(?:bal(?:ance)?|lmt|limit)\b[^\d\n]{0,30}(?:rs\.?|inr|₹)?\s*[\d,]+(?:\.\d{1,2})?/gi,
    /\b(?:balance|credit\s+limit)\s*(?:is|:)[^\d\n]{0,20}(?:rs\.?|inr|₹)?\s*[\d,]+(?:\.\d{1,2})?/gi,
    /\boutstanding\b[^\d\n]{0,20}(?:rs\.?|inr|₹)?\s*[\d,]+(?:\.\d{1,2})?/gi,
];
/**
 * Reference number — the UPI/bank txn ref. Used by B6's cross-sender dedup: the
 * wallet's SMS and the bank's SMS for one rupee movement quote the SAME ref, and
 * so do a bank's SMS and its email for the same debit.
 *
 * Kept as a STRING — refs carry leading zeros ("030870357454") — and admits an
 * alphanumeric prefix, because NEFT/IMPS UTRs are not numeric ("N186212345678").
 */
exports.REF_PATTERNS = [
    /\bref(?:erence)?\.?\s*(?:no|number)?\.?\s*:?\s*([A-Z]{0,5}\d{9,16})\b/i,
    /\butr\.?\s*(?:no|number)?\.?\s*:?\s*([A-Z]{0,5}\d{9,16})\b/i,
    /\bumrn\.?\s*:?\s*([A-Z]{0,6}\d{9,18})\b/i,
];
/**
 * Merchant fragment, first match wins. Everything downstream treats this as a
 * HINT (it is `merchantRaw`); the categorization worker cleans it up.
 */
exports.MERCHANT_PATTERNS = [
    // UPI VPA — "to VPA swiggy@ybl", "towards VPA paytm.x@pty", "credited to
    // zomato@paytm". Keep the local part.
    /\b(?:to|towards)\s+(?:VPA\s+)?([A-Za-z0-9][A-Za-z0-9._-]*@[A-Za-z][A-Za-z0-9.]*)/i,
    // Axis and ICICI pack it into an Info field: "Info- UPI/P2M/123456/SWIGGY.",
    // "Info: CITY GROCERS RETAIL." — before the generic pattern, which would
    // otherwise grab a timestamp out of "on Jul 12, 2026 at 12:33:12". The
    // delimiter is REQUIRED: without it this matches inside "we would like to
    // inform you that Rs. 1284.35 …" and books "rm you that Rs" as the merchant.
    /\bInfo\b\s*[:\-]\s*([^.;\n]+)/i,
    // "at AMAZON on …", "to SWIGGY Refno …", "towards MACBOOK PRO." — stop at the
    // first trailing token (date / ref no.) or punctuation. Must START WITH A
    // LETTER: "at 12:33:12" is a clock, not a shop.
    /\b(?:at|to|towards)\s+([A-Za-z][A-Za-z0-9 .&'-]{1,40}?)(?=\s+(?:on|dated|ref|refno|upi|avl|umrn)\b|[.;,:(\n]|$)/i,
];
/**
 * Rupee string -> integer paise via string arithmetic. `parseFloat` is banned
 * on money: 420.50 * 100 is 42049.999999999993 in IEEE-754.
 */
function toPaise(raw) {
    const [rupees, paise = ''] = raw.replace(/,/g, '').split('.');
    return (Number.parseInt(rupees, 10) * 100 +
        Number.parseInt(paise.slice(0, 2).padEnd(2, '0') || '0', 10));
}
/** Pattern order decides — used where the grammars are ranked (merchant, ref). */
function firstMatch(patterns, text) {
    for (const re of patterns) {
        const m = re.exec(text);
        if (m?.[1])
            return m[1];
    }
    return null;
}
/** POSITION decides, not pattern order. Used for money. See `amountAt`. */
function leftmostMatch(patterns, text) {
    let best = null;
    for (const re of patterns) {
        const m = re.exec(text);
        if (m?.[1] && (best === null || m.index < best.index))
            best = { value: m[1], index: m.index };
    }
    return best;
}
function any(patterns, text) {
    return patterns.some((re) => re.test(text));
}
/**
 * Blanks out every balance/limit clause, preserving length so that every index
 * into the result is still a valid index into the ORIGINAL body (the merchant
 * grammar reads the original, anchored at the amount's index).
 * Exported so the excision itself is tested, not just its consequences.
 */
function maskBalances(text) {
    return exports.BALANCE_CLAUSE_PATTERNS.reduce((masked, re) => masked.replace(re, (m) => ' '.repeat(m.length)), text);
}
/** Drops "will be debited" clauses so a PRE-NOTICE cannot look like a debit. */
function stripFutureClauses(text) {
    return exports.FUTURE_DEBIT_PATTERNS.reduce((t, re) => t.replace(new RegExp(re.source, 'gi'), ' '), text);
}
/**
 * ★ THE AMOUNT OF THE TRANSACTION — the money decision, and the one that must
 * never be wrong. Two independent guarantees, in order:
 *
 *   1. EXCISION — balance/limit clauses are removed from the search space
 *      entirely (`maskBalances`). An amount the parser cannot see cannot be
 *      booked. A real ICICI card body has three amounts; after excision it
 *      has exactly one, so 348.90 is not a preference — it is the only candidate.
 *   2. LEFTMOST MATCH WINS across ALL patterns (not first-pattern-wins, which is
 *      what shipped): whatever survives, the EARLIEST occurrence in the body is
 *      the transaction. Bank grammars lead with the amount; the trailing clauses
 *      are context.
 *
 * The bug this replaces: on `A/C X1234 debited by 35.0 … Avl Bal Rs 800.50`, the
 * currency-prefixed pattern ran first and booked 800.50 — the BALANCE — as the
 * spend. Fixtured in sms-parser.spec.ts, permanently.
 */
function amountAt(text) {
    const m = leftmostMatch(exports.AMOUNT_PATTERNS, maskBalances(text));
    if (m === null)
        return null;
    const cents = toPaise(m.value);
    return Number.isInteger(cents) && cents > 0
        ? { cents, index: m.index }
        : null;
}
function amountCentsOf(text) {
    return amountAt(text)?.cents ?? null;
}
/**
 * The merchant is named in the TRANSACTION CLAUSE, which follows the amount — so
 * only look after it. Long email-shaped bodies are full of prose that the
 * "to <merchant>" grammar happily eats otherwise: HDFC's real card email opens
 * "We would like to inform you that Rs. 1284.35 …", which booked the merchant as
 * "inform you that Rs" until this anchor existed.
 */
exports.REFUND_MERCHANT_PATTERNS = [
    /\bfrom\s+(?:VPA\s+)?([A-Za-z0-9][A-Za-z0-9._-]*@[A-Za-z][A-Za-z0-9.]*)/i,
    /\bInfo\b\s*[:\-]\s*([^.;\n]+)/i,
    /\bfrom\s+([A-Za-z][A-Za-z0-9 .&'-]{1,40}?)(?=\s+(?:on|dated|ref|refno|upi|avl|umrn|for|against)\b|[.;,:(\n]|$)/i,
    /\b(?:at|towards)\s+([A-Za-z][A-Za-z0-9 .&'-]{1,40}?)(?=\s+(?:on|dated|ref|refno|upi|avl|umrn|for|against)\b|[.;,:(\n]|$)/i,
];
function merchantOf(fullText, amountIndex) {
    const text = fullText.slice(amountIndex);
    const merchant = firstMatch(exports.MERCHANT_PATTERNS, text);
    if (!merchant)
        return null;
    // A VPA carries its handle ("swiggy@ybl"); the local part is the merchant.
    const cleaned = (merchant.includes('@') ? merchant.split('@')[0] : merchant).trim();
    return cleaned || null;
}
function refundMerchantOf(fullText, amountIndex) {
    const text = fullText.slice(amountIndex);
    const merchant = firstMatch(exports.REFUND_MERCHANT_PATTERNS, text);
    if (!merchant)
        return null;
    const cleaned = (merchant.includes('@') ? merchant.split('@')[0] : merchant).trim();
    return cleaned || null;
}
/** Every message lands in exactly one class. Nothing is silently dropped. */
function classifySms(body) {
    const text = body.trim();
    if (!text)
        return { kind: 'non_financial' };
    // 1. OTP FIRST — it quotes the amount and merchant of a purchase that has not
    // been debited yet. Booking it double-counts.
    if (any(exports.OTP_PATTERNS, text))
        return { kind: 'non_financial' };
    // 2. Bodies that can never be a completed debit.
    if (any(exports.NON_FINANCIAL_PATTERNS, text))
        return { kind: 'non_financial' };
    // 3. Card bill — parsed for the reminders plan, never booked.
    if (any(exports.CARD_BILL_PATTERNS, text)) {
        const total = firstMatch(exports.TOTAL_DUE_PATTERNS, text);
        const min = firstMatch(exports.MIN_DUE_PATTERNS, text);
        return {
            kind: 'card_bill',
            bill: {
                totalDueCents: total ? toPaise(total) : null,
                minDueCents: min ? toPaise(min) : null,
                dueDate: firstMatch(exports.DUE_DATE_PATTERNS, text),
            },
        };
    }
    // 4. Reversal — keeps its ref (the probe's only key) and its amount.
    if (any(exports.REVERSAL_PATTERNS, text)) {
        return {
            kind: 'reversal',
            amountCents: amountCentsOf(text),
            refId: firstMatch(exports.REF_PATTERNS, text),
        };
    }
    // A debit verb that survives the removal of "will be …" is a COMPLETED debit.
    // Tense, not vocabulary, is what separates the e-mandate pre-notice from the
    // charge itself — they otherwise carry the same amount, merchant and phrase.
    const completed = stripFutureClauses(text);
    const isDebitDirection = any(exports.DEBIT_VERBS, completed);
    // 5. A debit that has not happened yet — and ONLY that. "standing instruction"
    // is NOT an upcoming marker: banks use it in completed SI debit alerts too.
    if (!isDebitDirection && any(exports.UPCOMING_PATTERNS, text))
        return { kind: 'upcoming' };
    // 6a. Explicit refund — credited back by a merchant (not salary/general income).
    // Kept separate from future-tense promises ("will be refunded") and generic credits.
    if (!isDebitDirection && any(exports.REFUND_PATTERNS, text)) {
        if (any(exports.FUTURE_REFUND_PATTERNS, text)) {
            return { kind: 'upcoming' };
        }
        const refundAmount = amountAt(text);
        if (refundAmount !== null && refundAmount.cents > exports.AMOUNT_CAP_CENTS) {
            return { kind: 'financial_unparsed' };
        }
        if (refundAmount !== null) {
            return {
                kind: 'refund',
                parsed: {
                    amountCents: refundAmount.cents,
                    merchantRaw: refundMerchantOf(text, refundAmount.index),
                    refId: firstMatch(exports.REF_PATTERNS, text),
                },
            };
        }
    }
    // 6b. Incoming money — only when nothing settles the direction as outgoing or refund.
    if (!isDebitDirection && any(exports.CREDIT_PATTERNS, text))
        return { kind: 'credit' };
    // 7. The debit parse. This is the ONLY branch that can create an expense.
    const amount = amountAt(text);
    // ★ THE CAP, in the deterministic tier too (the AI tier has always had one).
    // An amount this large is a mis-read far more often than it is a real debit —
    // and it overflows the int4 the ledger stores paise in, which used to 500 the
    // whole batch. It is NOT dropped: it goes to Layer 2, where it books nothing
    // (the rails cap it too) and stays visible as a deferral.
    if (amount !== null && amount.cents > exports.AMOUNT_CAP_CENTS) {
        return { kind: 'financial_unparsed' };
    }
    if (amount !== null && (isDebitDirection || any(exports.DEBIT_HINTS, completed))) {
        return {
            kind: 'debit',
            parsed: {
                amountCents: amount.cents,
                merchantRaw: merchantOf(text, amount.index),
                refId: firstMatch(exports.REF_PATTERNS, text),
            },
        };
    }
    // 8. An amount that is a balance or a limit — AFTER the debit parse, because
    // real debit alerts quote these lines.
    if (any(exports.INFORMATIONAL_PATTERNS, text))
        return { kind: 'non_financial' };
    // 9. It IS financial, the grammar just can't read it → Layer 2, under the
    // verification rails. Never guessed, never dropped.
    if (amount !== null)
        return { kind: 'financial_unparsed' };
    return { kind: 'non_financial' };
}
/**
 * The shipped contract, unchanged: null = "not a debit I recognize".
 * Thin wrapper over `classifySms` — the classifier is the single source of truth.
 */
function parseDebitSms(body) {
    const result = classifySms(body);
    return result.kind === 'debit' ? result.parsed : null;
}
