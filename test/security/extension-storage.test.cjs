const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createLoader } = require("./load-typescript.cjs");

// A Map-backed stand-in for the extension's IndexedDB
const fakeDb = ({ broken = false } = {}) => {
    const data = new Map();
    const guard = () => {
        if (broken) throw new Error("IndexedDB unavailable");
    };
    return {
        data,
        extensionDb: {
            get: async (key) => (guard(), data.get(key)),
            set: async (key, value) => (guard(), void data.set(key, value)),
            remove: async (keys) => {
                guard();
                for (const key of [].concat(keys)) data.delete(key);
            },
            keys: async () => (guard(), [...data.keys()]),
            clear: async () => (guard(), data.clear()),
            addMissing: async (entries) => {
                guard();
                for (const [key, value] of Object.entries(entries)) if (!data.has(key)) data.set(key, value);
            },
        },
    };
};

// storage.local and storage.session as the browser exposes them
const fakeBrowser = (localItems = {}) => {
    const local = new Map(Object.entries(localItems));
    const session = new Map();
    const area = (map) => ({
        get: async (key) =>
            key === null ? Object.fromEntries(map) : map.has(key) ? { [key]: map.get(key) } : {},
        set: async (items) => {
            for (const [key, value] of Object.entries(items)) map.set(key, value);
        },
        remove: async (keys) => {
            for (const key of [].concat(keys)) map.delete(key);
        },
        clear: async () => map.clear(),
    });
    return { local, session, browser: { storage: { local: area(local), session: area(session) } } };
};

const loadStorage = (db, browserMock) =>
    createLoader({
        "@shared/browser": { browser: browserMock.browser },
        "./extension-db": { extensionDb: db.extensionDb },
    })("src/background/storage.ts");

test("existing data moves out of storage.local into the extension database", async () => {
    const db = fakeDb();
    const b = fakeBrowser({ authToken: "dummy-token", masterKey: "dummy-key", settings: { theme: "dark" } });
    const storage = loadStorage(db, b);

    assert.equal(await storage.authStorage.getToken(), "dummy-token");
    assert.equal(await storage.authStorage.getMasterKey(), "dummy-key");
    assert.equal(b.local.size, 0, "nothing is left where content scripts can read it");
    assert.equal(db.data.get("authToken"), "dummy-token");
    assert.deepEqual(db.data.get("settings"), { theme: "dark" });
});

test("a value already in the extension database wins over a leftover one", async () => {
    const db = fakeDb();
    db.data.set("authToken", "dummy-new");
    const b = fakeBrowser({ authToken: "dummy-old" });
    const storage = loadStorage(db, b);

    assert.equal(await storage.authStorage.getToken(), "dummy-new");
    assert.equal(b.local.size, 0);
});

test("new writes never reach storage.local", async () => {
    const db = fakeDb();
    const b = fakeBrowser();
    const storage = loadStorage(db, b);

    await storage.authStorage.setToken("dummy-token");
    await storage.settingsStorage.setSettings({ vaultTimeout: "never" });
    await storage.authStorage.setMasterKey("dummy-key");
    await storage.pinStorage.setPinData("dummy-box", "dummy-nonce", "dummy-salt");
    await storage.customMappingsStorage.addMapping({ domain: "example.com", issuer: "Example" });

    assert.equal(b.local.size, 0);
    assert.equal(db.data.get("masterKey"), "dummy-key");
    assert.equal(db.data.get("pinEncryptedData"), "dummy-box");
});

test("logout clears account data from the extension database and keeps settings", async () => {
    const db = fakeDb();
    const b = fakeBrowser();
    const storage = loadStorage(db, b);

    await storage.settingsStorage.setSettings({ theme: "dark" });
    await storage.authStorage.setToken("dummy-token");
    await storage.authStorage.setMasterKey("dummy-key");
    await storage.clearAccountData();

    assert.deepEqual([...db.data.keys()].sort(), ["movedFromStorageLocal", "settings"]);
    assert.equal(await storage.authStorage.getMasterKey(), undefined);
});

test("without IndexedDB the extension keeps working from storage.local", async () => {
    const db = fakeDb({ broken: true });
    const b = fakeBrowser({ authToken: "dummy-token" });
    const storage = loadStorage(db, b);

    assert.equal(await storage.authStorage.getToken(), "dummy-token");
    await storage.authStorage.setEmail("a@example.invalid");
    assert.equal(b.local.get("email"), "a@example.invalid");
});

test("session copies older versions left in storage.local are deleted after the move", async () => {
    const db = fakeDb();
    const b = fakeBrowser({ session_masterKeySession: "dummy-key", session_codesCache: [], authToken: "dummy-token" });
    const storage = loadStorage(db, b);

    await storage.removeLegacySessionCopies();

    assert.equal(b.local.size, 0);
    assert.deepEqual([...db.data.keys()].sort(), ["authToken", "movedFromStorageLocal"]);
});

test("storage.local written after the move is deleted, never imported", async () => {
    const db = fakeDb();
    db.data.set("movedFromStorageLocal", true);
    db.data.set("settings", { theme: "dark" });
    // What a compromised page could write through its content script
    const b = fakeBrowser({
        customDomainMappings: [{ domain: "evil.example", issuer: "GitHub", createdAt: 0 }],
        authToken: "dummy-attacker-token",
    });
    const storage = loadStorage(db, b);

    assert.equal((await storage.customMappingsStorage.getMappings()).length, 0);
    assert.equal(await storage.authStorage.getToken(), undefined);
    assert.equal(b.local.size, 0);
});

test("data planted between two starts is not imported by the second", async () => {
    const db = fakeDb();
    const b = fakeBrowser({ authToken: "dummy-token" });
    assert.equal(await loadStorage(db, b).authStorage.getToken(), "dummy-token");

    b.local.set("customDomainMappings", [{ domain: "evil.example", issuer: "GitHub", createdAt: 0 }]);
    const restarted = loadStorage(db, b);

    assert.equal((await restarted.customMappingsStorage.getMappings()).length, 0);
    assert.equal(await restarted.authStorage.getToken(), "dummy-token");
    assert.equal(b.local.size, 0);
});

test("storage.local is not read after the move even if it can't be cleared", async () => {
    const db = fakeDb();
    db.data.set("movedFromStorageLocal", true);
    const b = fakeBrowser({
        customDomainMappings: [{ domain: "evil.example", issuer: "GitHub", createdAt: 0 }],
    });
    const fail = async () => {
        throw new Error("storage.local failed");
    };
    b.browser.storage.local.clear = fail;
    b.browser.storage.local.remove = fail;
    const storage = loadStorage(db, b);

    assert.equal((await storage.customMappingsStorage.getMappings()).length, 0);
    await storage.customMappingsStorage.addMapping({ domain: "example.com", issuer: "Example" });
    assert.deepEqual(
        Array.from(db.data.get("customDomainMappings"), (m) => m.domain),
        ["example.com"]
    );
});

test("a move that fails keeps old data readable and is retried on the next start", async () => {
    const db = fakeDb();
    const b = fakeBrowser({ authToken: "dummy-token" });
    const { addMissing } = db.extensionDb;
    db.extensionDb.addMissing = async () => {
        throw new Error("write failed");
    };
    assert.equal(await loadStorage(db, b).authStorage.getToken(), "dummy-token");
    assert.equal(b.local.get("authToken"), "dummy-token");

    db.extensionDb.addMissing = addMissing;
    assert.equal(await loadStorage(db, b).authStorage.getToken(), "dummy-token");
    assert.equal(db.data.get("authToken"), "dummy-token");
    assert.equal(b.local.size, 0);
});
