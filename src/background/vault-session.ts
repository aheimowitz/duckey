/**
 * Revokes asynchronous work when the vault locks, logs out or changes account.
 * Only short storage commits belong on this queue, never network requests/KDFs.
 */
let generation = 0;
let transitions = 0;
let writes: Promise<unknown> = Promise.resolve();

export const vaultGeneration = (): number => generation;

export const isCurrentVaultSession = (expected: number): boolean =>
    expected === generation && transitions === 0;

const serialize = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = writes.then(operation);
    writes = next.catch(() => {});
    return next;
};

/**
 * A clear waits for already-started writes; later stale writes are skipped.
 * Resolves false only when the write was skipped. A write that ran is reported
 * as done even if a clear started meanwhile: that clear is queued behind it and
 * removes the result, so no secret survives and the caller isn't told it failed.
 */
export const commitVaultWrite = (
    expected: number,
    operation: () => Promise<void>
): Promise<boolean> =>
    serialize(async () => {
        if (!isCurrentVaultSession(expected)) return false;
        await operation();
        return true;
    });

/** Invalidate synchronously, before the first storage operation can yield. */
export const transitionVaultSession = (operation: () => Promise<void>): Promise<void> => {
    generation++;
    transitions++;
    return serialize(operation).finally(() => {
        transitions--;
    });
};
