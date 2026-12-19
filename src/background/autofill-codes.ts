/**
 * What content scripts may ask the background for, and the secret-free shape
 * codes take on their way to a web page.
 *
 * Content scripts run inside web pages. Browsers keep them apart from the
 * page's own scripts, but they share its process, so anything sent to them
 * should be safe to lose to a compromised page. Secrets never are: with one,
 * anyone can make that account's codes forever. So the page gets finished
 * codes, which expire within a period, and only the background holds secrets.
 */
import { generateOTPs } from "@shared/otp";
import type { AutofillCode, Code, CodeName } from "@shared/types";

/**
 * Messages a content script may send. Everything else (the full vault,
 * unlocking, settings and site changes, editing codes) needs one of the
 * extension's own pages.
 */
export const CONTENT_SCRIPT_MESSAGES: ReadonlySet<string> = new Set([
    "GET_SETTINGS",
    "GET_AUTOFILL_CODES",
    "LIST_CODE_NAMES",
    "PICK_AUTOFILL_CODE",
    "OPEN_LOGIN_PAGE",
    "OPEN_POPUP",
    "IS_OWN_CODE",
    "REPORT_DETECTION_PROBLEM",
    "CAN_SUGGEST_REPORT",
    "CLAIM_REPORT_SUGGESTION",
    "ANSWER_REPORT_SUGGESTION",
]);

/** A code's current and next OTP, without its secret */
export const toAutofillCode = (code: Code, timeOffset: number, now = Date.now()): AutofillCode => {
    const [otp, nextOtp] = generateOTPs(code, timeOffset, now);
    const autofillCode: AutofillCode = { id: code.id, issuer: code.issuer, otp, nextOtp };
    if (code.account) autofillCode.account = code.account;
    if (code.type !== "hotp" && code.period > 0) {
        const periodMs = code.period * 1000;
        const serverNow = now + timeOffset;
        // End of the current period on the server's clock, then back to this device's
        const periodEnd = (Math.floor(serverNow / periodMs) + 1) * periodMs;
        autofillCode.period = code.period;
        autofillCode.expiresAt = periodEnd - timeOffset;
    }
    return autofillCode;
};

/** A code's name and account, for the in-page search */
export const toCodeName = (code: Code): CodeName =>
    code.account ? { id: code.id, issuer: code.issuer, account: code.account } : { id: code.id, issuer: code.issuer };
