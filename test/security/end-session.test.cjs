const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createLoader } = require("./load-typescript.cjs");

const loadApi = (fetch) => {
    const errors = [];
    const api = createLoader(
        { "./code": {}, "./crypto": {}, zod: require("zod") },
        { fetch, console: { log() {}, warn() {}, error: (...args) => errors.push(args) } }
    )("src/shared/api.ts");
    return { api, errors };
};

test("ending a session sends its token to the user's server", async () => {
    const requests = [];
    const { api } = loadApi(async (url, { method, headers }) => {
        requests.push([method, url, headers["X-Auth-Token"]]);
        return { ok: true };
    });
    api.setApiBaseUrl("https://ente.example.invalid");
    await api.endSession("dummy-token");
    assert.deepEqual(requests, [["POST", "https://ente.example.invalid/users/logout", "dummy-token"]]);
});

test("ending a session that is already gone is not logged as an error", async () => {
    const { api, errors } = loadApi(async () => ({ ok: false, status: 401, text: async () => "dummy" }));
    await assert.rejects(api.endSession("dummy-token"), { status: 401 });
    assert.deepEqual(errors, []);
});
