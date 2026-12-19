/**
 * Key-value storage in the extension's own IndexedDB.
 *
 * storage.local is shared with content scripts: Chrome and Firefox let a
 * content script read and write it, and send its changes to every tab. A
 * content script runs in the web page's process, so whatever storage.local
 * holds (the master key, the auth token, settings, site mappings) is open to
 * a page that compromises its process.
 *
 * IndexedDB belongs to an origin. The background runs on the extension's
 * origin, so this database is the extension's alone. A content script that
 * opens IndexedDB gets the web page's database instead, and the browser
 * never hands the extension's data to a web page's process.
 */

const DB_NAME = "duckey";
const DB_VERSION = 1;
const STORE = "kv";

let dbPromise: Promise<IDBDatabase> | null = null;

const openDb = (): Promise<IDBDatabase> => {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains(STORE)) {
                request.result.createObjectStore(STORE);
            }
        };
        request.onsuccess = () => {
            const db = request.result;
            // Reopen next time if the browser closes the connection
            db.onclose = () => {
                dbPromise = null;
            };
            db.onversionchange = () => {
                db.close();
                dbPromise = null;
            };
            resolve(db);
        };
        request.onerror = () => reject(request.error ?? new Error("Failed to open extension storage"));
        request.onblocked = () => reject(new Error("Extension storage is blocked by another connection"));
    });
    dbPromise.catch(() => {
        dbPromise = null;
    });
    return dbPromise;
};

/** Run one transaction and resolve with the request's result once it commits */
const run = async <T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest<T> | void
): Promise<T> => {
    const db = await openDb();
    return new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const request = operation(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(request ? request.result : (undefined as T));
        tx.onerror = () => reject(tx.error ?? new Error("Extension storage request failed"));
        tx.onabort = () => reject(tx.error ?? new Error("Extension storage request aborted"));
    });
};

export const extensionDb = {
    get: <T>(key: string): Promise<T | undefined> =>
        run<T | undefined>("readonly", (store) => store.get(key) as IDBRequest<T | undefined>),

    set: async (key: string, value: unknown): Promise<void> => {
        await run("readwrite", (store) => {
            store.put(value, key);
        });
    },

    remove: async (keys: string | string[]): Promise<void> => {
        const list = Array.isArray(keys) ? keys : [keys];
        if (list.length === 0) return;
        await run("readwrite", (store) => {
            for (const key of list) store.delete(key);
        });
    },

    keys: async (): Promise<string[]> =>
        (await run<IDBValidKey[]>("readonly", (store) => store.getAllKeys())).map(String),

    clear: async (): Promise<void> => {
        await run("readwrite", (store) => {
            store.clear();
        });
    },

    /** Store entries whose keys aren't there yet, in one transaction */
    addMissing: async (entries: Record<string, unknown>): Promise<void> => {
        await run("readwrite", (store) => {
            for (const [key, value] of Object.entries(entries)) {
                // add() fails on an existing key; keep the stored value instead
                const request = store.add(value, key);
                request.onerror = (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                };
            }
        });
    },
};
