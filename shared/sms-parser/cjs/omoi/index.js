"use strict";
/**
 * omoi-sms-parser (vendored, MIT License © 2026 Abhiraj Sinha)
 * Pure on-device Indian bank/UPI SMS parser. Zero runtime dependencies, zero I/O.
 *
 * Source: https://github.com/abhirajsinha/omoi-sms-parser
 * Note: Test-only `corpus.ts` is omitted from the mobile bundle.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SMS_BODY_MAX_CHARS = exports.AMOUNT_CAP_CENTS = exports.maskBalances = exports.toPaise = exports.parseDebitSms = exports.classifySms = exports.BANK_HEADER_FAMILIES = exports.canBook = exports.classifySender = void 0;
// Layer 0 — the sender gate.
var sender_1 = require("./sender");
Object.defineProperty(exports, "classifySender", { enumerable: true, get: function () { return sender_1.classifySender; } });
Object.defineProperty(exports, "canBook", { enumerable: true, get: function () { return sender_1.canBook; } });
Object.defineProperty(exports, "BANK_HEADER_FAMILIES", { enumerable: true, get: function () { return sender_1.BANK_HEADER_FAMILIES; } });
// Layer 1 — the deterministic body grammar.
var parser_1 = require("./parser");
Object.defineProperty(exports, "classifySms", { enumerable: true, get: function () { return parser_1.classifySms; } });
Object.defineProperty(exports, "parseDebitSms", { enumerable: true, get: function () { return parser_1.parseDebitSms; } });
Object.defineProperty(exports, "toPaise", { enumerable: true, get: function () { return parser_1.toPaise; } });
Object.defineProperty(exports, "maskBalances", { enumerable: true, get: function () { return parser_1.maskBalances; } });
Object.defineProperty(exports, "AMOUNT_CAP_CENTS", { enumerable: true, get: function () { return parser_1.AMOUNT_CAP_CENTS; } });
Object.defineProperty(exports, "SMS_BODY_MAX_CHARS", { enumerable: true, get: function () { return parser_1.SMS_BODY_MAX_CHARS; } });
