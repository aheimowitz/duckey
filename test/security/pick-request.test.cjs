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
