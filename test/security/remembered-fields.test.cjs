const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createLoader } = require("./load-typescript.cjs");

const loadShared = () => createLoader()("src/shared/remembered-field.ts");

const loadStorage = () => {
    const data = new Map();
    const extensionDb = {
        get: async (key) => data.get(key),
        set: async (key, value) => void data.set(key, value),
        remove: async (keys) => { for (const key of [].concat(keys)) data.delete(key); },
        keys: async () => [...data.keys()],
        clear: async () => data.clear(),
        addMissing: async () => {},
    };
    const area = { get: async () => ({}), set: async () => {}, remove: async () => {}, clear: async () => {} };
    const load = createLoader({
        "@shared/browser": { browser: { storage: { local: area, session: area } } },
        "./extension-db": { extensionDb },
    });
    return load("src/background/storage.ts");
};

const field = (overrides = {}) => ({ kind: "single", type: "tel", name: "pin", maxLength: 6, ...overrides });

test("ids made up per page load are not used, stable ones are", () => {
    const { looksGenerated } = loadShared();
    for (const id of [":r1:", "input28", "mat-input-0", "radix-3", "a8f3e91c", "field_1"])
        assert.equal(looksGenerated(id), true, id);
    for (const id of ["input__phone_verification_pin", "otp", "2fa", "idTxtBx_SAOTCC_OTC", "user[two_factor_code]", "app_totp"])
        assert.equal(looksGenerated(id), false, id);
});

test("a description from a page is checked and stripped to known parts", () => {
    const { parseFingerprint } = loadShared();
    assert.deepEqual({ ...parseFingerprint({ ...field(), host: "bank.example", value: "123456" }) }, field());
    for (const bad of [
        null, "pin", field({ kind: "other" }), field({ type: "email" }), field({ name: "x".repeat(201) }),
        field({ name: { a: 1 } }), field({ maxLength: -1 }), field({ name: undefined }),
    ])
        assert.equal(parseFingerprint(bad), null);
    assert.ok(parseFingerprint({ kind: "split", type: "text" }), "digit boxes need no name");
});

test("fields are kept per exact host, without duplicates, up to a limit", async () => {
    const { rememberedFieldsStorage: fields } = loadStorage();
    await fields.add("example.com", field());
    await fields.add("example.com", field());
    await fields.add("login.example.com", field({ name: "code" }));
    assert.equal((await fields.getForHost("example.com")).length, 1);
    assert.equal((await fields.getForHost("login.example.com"))[0].name, "code");
    assert.equal((await fields.getForHost("other.example.com")).length, 0);

    for (let i = 0; i < 8; i++) await fields.add("example.com", field({ name: `n${i}` }));
    assert.deepEqual(Array.from(await fields.getForHost("example.com"), (f) => f.name), ["n7", "n6", "n5", "n4", "n3"]);
    assert.equal((await fields.getForHost("login.example.com")).length, 1);
});

test("removing a field leaves the site's others", async () => {
    const { rememberedFieldsStorage: fields } = loadStorage();
    const { fieldKey } = loadShared();
    await fields.add("example.com", field());
    await fields.add("example.com", field({ name: "code" }));
    await fields.remove("example.com", fieldKey(field()));
    assert.deepEqual(Array.from(await fields.getAll(), (f) => f.name), ["code"]);
});

test("logging in keeps remembered fields, logging out clears them", async () => {
    const { rememberedFieldsStorage: fields, clearAccountData } = loadStorage();
    await fields.add("example.com", field());
    await clearAccountData({ keepSiteSetup: true });
    assert.equal((await fields.getAll()).length, 1);
    await clearAccountData();
    assert.equal((await fields.getAll()).length, 0);
});

test("a page can save and read only its own site's fields", () => {
    const { CONTENT_SCRIPT_MESSAGES } = createLoader({ "@shared/otp": {} })("src/background/autofill-codes.ts");
    assert.ok(CONTENT_SCRIPT_MESSAGES.has("GET_SITE_FIELDS") && CONTENT_SCRIPT_MESSAGES.has("REMEMBER_FIELD"));
    assert.ok(!CONTENT_SCRIPT_MESSAGES.has("GET_REMEMBERED_FIELDS"));
    assert.ok(!CONTENT_SCRIPT_MESSAGES.has("DELETE_REMEMBERED_FIELD"));
});
