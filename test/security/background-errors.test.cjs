const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createLoader } = require("./load-typescript.cjs");

// contextMenus as Chrome behaves: calls take effect in order, and adding an id
// that is already there is an error
const fakeMenus = () => {
    const items = [];
    const errors = [];
    return {
        items,
        errors,
        contextMenus: {
            removeAll: async () => void (items.length = 0),
            create: ({ id }) => (items.includes(id) ? errors.push(id) : items.push(id)),
        },
    };
};
const MENU_IDS = ["duckey-fill-code", "duckey-report-field", "duckey-report-page"];

test("overlapping menu setups add each item once", async () => {
    const menus = fakeMenus();
    const { createContextMenu } = createLoader({
        "@shared/browser": { browser: { contextMenus: menus.contextMenus }, isFirefox: () => false },
    })("src/background/context-menu.ts");

    await Promise.all([createContextMenu(), createContextMenu()]);
    assert.deepEqual(menus.errors, []);
    assert.deepEqual(menus.items, MENU_IDS);

    // A later setup still rebuilds the menu
    menus.items.length = 0;
    await createContextMenu();
    assert.deepEqual(menus.items, MENU_IDS);
});

const loadSync = (fetch) => {
    const logged = { log: [], error: [] };
    const sync = createLoader(
        {
            "./auth": { getToken: async () => "dummy-token", getMasterKey: async () => "dummy-key" },
            "./storage": { codesStorage: {}, settingsStorage: {} },
            "./vault-session": { vaultGeneration: () => 1, isCurrentVaultSession: () => true },
            "@shared/code": {},
            "@shared/crypto": {},
            "./crypto": {},
            "@shared/types": {},
            zod: require("zod"),
        },
        {
            fetch,
            // The errors thrown here come from outside the loader's context
            Error,
            console: {
                log: (...args) => logged.log.push(args),
                warn() {},
                error: (...args) => logged.error.push(args),
            },
        }
    )("src/background/sync.ts");
    return { sync, logged };
};

test("a sync that can't reach the server is not logged as an error", async () => {
    const { sync, logged } = loadSync(async () => {
        throw new TypeError("Failed to fetch");
    });

    await sync.syncInBackground();
    assert.deepEqual(logged.error, []);
    assert.equal(logged.log.filter(([m]) => m.startsWith("Couldn't reach the server")).length, 1);
    // Callers that wait for the result still learn that it failed
    await assert.rejects(sync.syncCodes(), { name: "NetworkError", message: "Failed to fetch" });
});

test("a server error during sync is still logged as an error", async () => {
    const { sync, logged } = loadSync(async () => ({ ok: false, status: 500, text: async () => "dummy" }));

    await sync.syncInBackground();
    assert.equal(logged.error.filter(([m]) => m === "Failed to sync codes:").length, 1);
});
