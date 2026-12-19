/**
 * Reading an AutofillCode in the page. The background sends each code with the
 * one after it, so the page can roll over on time without asking again first.
 */
import type { AutofillCode } from "./types";

export interface LiveOtp {
    /** The code to show and fill, or "" once both codes sent have expired */
    otp: string;
    /** Share of the current period left, 0-1 */
    progress: number;
    /** True once the first code has expired: ask the background for fresh ones */
    stale: boolean;
}

export const liveOtp = (code: AutofillCode, now = Date.now()): LiveOtp => {
    if (code.expiresAt === undefined || !code.period) {
        // Counter-based codes don't expire
        return { otp: code.otp, progress: 1, stale: false };
    }
    const periodMs = code.period * 1000;
    if (now < code.expiresAt) {
        return { otp: code.otp, progress: (code.expiresAt - now) / periodMs, stale: false };
    }
    const nextExpiresAt = code.expiresAt + periodMs;
    if (now < nextExpiresAt) {
        return { otp: code.nextOtp, progress: (nextExpiresAt - now) / periodMs, stale: true };
    }
    return { otp: "", progress: 0, stale: true };
};
