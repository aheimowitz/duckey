const assert = require("node:assert/strict");
const { test } = require("node:test");
const otpauth = require("otpauth");
const { createLoader } = require("./load-typescript.cjs");

const SECRET = "JBSWY3DPEHPK3PXP";
const code = (overrides = {}) => ({
    id: "id-1", issuer: "GitHub", account: "me@example.com", type: "totp",
    secret: SECRET, algorithm: "sha1", length: 6, period: 30, ...overrides,
});

const load = () => {
    const loader = createLoader({ otpauth, jssha: require("jssha") });
    return {
        background: loader("src/background/autofill-codes.ts"),
        shared: loader("src/shared/autofill-code.ts"),
    };
};

const totpAt = (ms) =>
    new otpauth.TOTP({ secret: SECRET, algorithm: "SHA1", period: 30, digits: 6 }).generate({ timestamp: ms });

test("autofill codes carry no secret", () => {
    const { background } = load();
    for (const type of ["totp", "hotp", "steam"]) {
        const sent = background.toAutofillCode(code({ type, counter: 3 }), 0, 1_000_000);
        assert.ok(!JSON.stringify(sent).includes(SECRET), `${type} code leaked its secret`);
        assert.deepEqual(
            Object.keys(sent).sort(),
            type === "hotp"
                ? ["account", "id", "issuer", "nextOtp", "otp"]
                : ["account", "expiresAt", "id", "issuer", "nextOtp", "otp", "period"]
        );
    }
});

test("expiry lines up with the server's period, not the device's", () => {
    const { background } = load();
    // Device clock 7s behind the server
    const offset = 7_000;
    const now = 1_700_000_005_000; // server time ...012s, 18s left in the period
    const sent = background.toAutofillCode(code(), offset, now);
    assert.equal(sent.otp, totpAt(now + offset));
    assert.equal(sent.nextOtp, totpAt(now + offset + 30_000));
    assert.equal(sent.expiresAt + offset, Math.ceil((now + offset) / 30_000) * 30_000);
});

test("the page rolls over to the next code on time, then asks for fresh ones", () => {
    const { background, shared } = load();
    const now = 1_700_000_005_000;
    const sent = background.toAutofillCode(code(), 0, now);

    const before = shared.liveOtp(sent, sent.expiresAt - 1);
    assert.equal(before.otp, sent.otp);
    assert.equal(before.stale, false);

    const after = shared.liveOtp(sent, sent.expiresAt);
    assert.equal(after.otp, sent.nextOtp);
    assert.equal(after.otp, totpAt(sent.expiresAt));
    assert.equal(after.stale, true);

    // Both codes expired: nothing to fill rather than a wrong code
    assert.equal(shared.liveOtp(sent, sent.expiresAt + 30_000).otp, "");
});

test("counter codes don't expire", () => {
    const { background, shared } = load();
    const sent = background.toAutofillCode(code({ type: "hotp", counter: 5 }), 0, 0);
    const live = shared.liveOtp(sent, Number.MAX_SAFE_INTEGER);
    assert.equal(live.otp, sent.otp);
    assert.equal(live.stale, false);
});

test("content scripts can't ask for the vault, other sites' codes, or change it", () => {
    const { background } = load();
    const allowed = background.CONTENT_SCRIPT_MESSAGES;
    for (const type of [
        "GET_CODES", "GET_CODES_FOR_DOMAIN", "SYNC_CODES", "ADD_CUSTOM_MAPPING", "DELETE_CUSTOM_MAPPING",
        "GET_CUSTOM_MAPPINGS", "CREATE_CODE", "UPDATE_CODE", "DELETE_CODE", "SET_SETTINGS", "FILL_CODE",
        "UNLOCK", "UNLOCK_WITH_PIN", "SET_PIN", "REMOVE_PIN", "LOGIN", "LOGIN_COMPLETE", "LOGOUT", "LOCK",
        "GET_AUTH_STATE", "SCAN_QR_FROM_PAGE", "GET_PROBLEM_REPORT",
        // Code names and picking any code: only the toolbar popup, which a page can't draw over
        "LIST_CODE_NAMES", "PICK_AUTOFILL_CODE", "GET_PICK_REQUEST", "CANCEL_PICK_REQUEST", "PICK_FOR_PAGE",
    ]) {
        assert.equal(allowed.has(type), false, `${type} is open to content scripts`);
    }
});

test("every message the content scripts send is allowed", () => {
    const fs = require("node:fs");
    const path = require("node:path");
    const { background } = load();
    const dir = path.join(__dirname, "../../src/content");
    const sent = new Set();
    for (const file of fs.readdirSync(dir)) {
        const source = fs.readFileSync(path.join(dir, file), "utf8");
        for (const [, type] of source.matchAll(/type:\s*"([A-Z_]+)"/g)) sent.add(type);
    }
    // Messages the background sends to content scripts, not the other way
    for (const inbound of [
        "FILL_OTP", "AUTH_STATE_CHANGED", "SITE_CODES_CHANGED", "OPEN_PICKER_AT_CONTEXT_TARGET", "COLLECT_PAGE_REPORT",
    ]) {
        sent.delete(inbound);
    }
    for (const type of sent) {
        assert.ok(background.CONTENT_SCRIPT_MESSAGES.has(type), `${type} is sent by a content script but blocked`);
    }
});
