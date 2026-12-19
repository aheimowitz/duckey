const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createLoader } = require("./load-typescript.cjs");

const load = () =>
    createLoader({ "./storage": { sessionStore: {} } })("src/background/pick-request.ts");

const request = (overrides = {}) => ({
    host: "example.com", tabId: 7, frameId: 0, createdAt: 1_000_000, ...overrides,
});

test("a fresh request can be answered from a popup over the same tab", () => {
    const { isUsablePickRequest } = load();
    assert.equal(isUsablePickRequest(request(), 1_000_000 + 5_000, 7), true);
});

test("a popup over another tab can't answer it", () => {
    const { isUsablePickRequest } = load();
    assert.equal(isUsablePickRequest(request(), 1_000_000 + 5_000, 8), false);
    // No active tab found
    assert.equal(isUsablePickRequest(request(), 1_000_000 + 5_000, -1), false);
});

test("a popup in its own tab or window skips the tab check but not the age check", () => {
    const { isUsablePickRequest, PICK_REQUEST_MAX_AGE_MS } = load();
    assert.equal(isUsablePickRequest(request(), 1_000_000 + 5_000, undefined), true);
    assert.equal(isUsablePickRequest(request(), 1_000_000 + PICK_REQUEST_MAX_AGE_MS + 1, undefined), false);
});

test("old, future-dated, missing or siteless requests are refused", () => {
    const { isUsablePickRequest, PICK_REQUEST_MAX_AGE_MS } = load();
    assert.equal(isUsablePickRequest(request(), 1_000_000 + PICK_REQUEST_MAX_AGE_MS + 1, 7), false);
    assert.equal(isUsablePickRequest(request(), 1_000_000 - 1, 7), false);
    assert.equal(isUsablePickRequest(undefined, 1_000_000, 7), false);
    assert.equal(isUsablePickRequest(request({ host: "" }), 1_000_000, 7), false);
});

const TOKEN_A = "a".repeat(32);
const TOKEN_B = "b".repeat(32);

test("the first popup to ask claims the request, and only it gets it again", () => {
    const { claimPickRequest } = load();
    const claimed = claimPickRequest(request(), 1_000_000 + 5_000, 7, TOKEN_A);
    assert.equal(claimed.claimedBy, TOKEN_A);
    assert.equal(claimed.host, "example.com");
    // The same popup asking again (React StrictMode runs effects twice)
    assert.equal(claimPickRequest(claimed, 1_000_000 + 6_000, 7, TOKEN_A).claimedBy, TOKEN_A);
    // A popup opened later, after the first was closed, gets nothing
    assert.equal(claimPickRequest(claimed, 1_000_000 + 6_000, 7, TOKEN_B), undefined);
});

test("a claim still needs a usable request and a real token", () => {
    const { claimPickRequest, PICK_REQUEST_MAX_AGE_MS } = load();
    assert.equal(claimPickRequest(request(), 1_000_000 + 5_000, 8, TOKEN_A), undefined);
    assert.equal(claimPickRequest(request(), 1_000_000 + PICK_REQUEST_MAX_AGE_MS + 1, 7, TOKEN_A), undefined);
    assert.equal(claimPickRequest(undefined, 1_000_000, 7, TOKEN_A), undefined);
    for (const token of [undefined, "", "short", 42, "x".repeat(129)]) {
        assert.equal(claimPickRequest(request(), 1_000_000 + 5_000, 7, token), undefined);
    }
});

test("only the claiming popup may answer", () => {
    const { claimPickRequest, isClaimedBy } = load();
    // Unclaimed: nobody may answer, so a popup must ask for it first
    assert.equal(isClaimedBy(request(), 1_000_000 + 5_000, 7, TOKEN_A), false);
    const claimed = claimPickRequest(request(), 1_000_000 + 5_000, 7, TOKEN_A);
    assert.equal(isClaimedBy(claimed, 1_000_000 + 6_000, 7, TOKEN_A), true);
    assert.equal(isClaimedBy(claimed, 1_000_000 + 6_000, 7, TOKEN_B), false);
    assert.equal(isClaimedBy(claimed, 1_000_000 + 6_000, 8, TOKEN_A), false);
});
