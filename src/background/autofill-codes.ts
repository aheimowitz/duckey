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
import type { AutofillCode, Code } from "@shared/types";

/**
 * Messages a content script may send. Everything else (the full vault, code
 * names, any other site's codes, unlocking, settings and site changes, editing
 * codes) needs one of the extension's own pages. Picking a code for a site no
 * code matches happens in the toolbar popup, which a page can't draw over.
 */
export const CONTENT_SCRIPT_MESSAGES: ReadonlySet<string> = new Set([
    "GET_SETTINGS",
    "GET_AUTOFILL_CODES",
    // A page can only have its own fields remembered, and codes still go only
    // to sites they match
    "GET_SITE_FIELDS",
    "REMEMBER_FIELD",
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
