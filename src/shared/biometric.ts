/**
 * Biometric unlock (issue #86) through WebAuthn: the device's own authenticator
 * (Windows Hello, Touch ID and the like), or a security key or phone (issue
 * #106, which is what makes it work on Linux). The PRF extension makes the
 * authenticator return a secret for a given input after it verifies the user;
 * the background script uses that secret to wrap the master key.
 *
 * These calls need a page (not the service worker) that keeps focus while the
 * system prompt is up. The toolbar popup closes when the prompt takes focus,
 * so callers there open a separate window first (see isInToolbarPopup).
 */
import { browser } from "./browser";
import type { BiometricConfig } from "./types";

const TIMEOUT_MS = 60_000;

/** PRF inputs and outputs, which older DOM typings may not know about */
interface PrfExtensionResults {
    prf?: {
        enabled?: boolean;
        results?: { first?: ArrayBuffer | ArrayBufferView };
    };
}

const toB64 = (bytes: ArrayBuffer | ArrayBufferView): string => {
    const view =
        bytes instanceof ArrayBuffer
            ? new Uint8Array(bytes)
            : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let binary = "";
    for (const b of view) binary += String.fromCharCode(b);
    return btoa(binary);
};

const fromB64 = (b64: string): Uint8Array<ArrayBuffer> => {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
};

const randomBytes = (n: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(n));

const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** For an authenticator that created a credential but gives no PRF output */
const cantUnlockMessage = (label: string): string =>
    label === "security key" || label === "your phone"
        ? `This ${label === "your phone" ? "phone" : "security key"} can't be used to unlock Duckey.`
        : `${capitalize(label)} on this device can't be used to unlock Duckey.`;

/** The device's own authenticator, by OS, or undefined where browsers have none (Linux) */
const platformLabel = (): string | undefined => {
    const platform =
        (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
        navigator.platform ??
        "";
    if (/win/i.test(platform)) return "Windows Hello";
    if (/mac/i.test(platform)) return "Touch ID";
    return undefined;
};

/**
 * What to call the authenticator in the UI. With a config, the one set up;
 * without, the one setup will most likely use: the device's own, or a security
 * key where there is none.
 */
export const biometricLabel = (config?: BiometricConfig): string => {
    if (config?.attachment === "cross-platform") {
        return config.transports?.includes("hybrid") ? "your phone" : "security key";
    }
    if (config && !config.attachment && config.transports && !config.transports.includes("internal")) {
        // A browser that doesn't report the attachment; go by transports
        return config.transports.includes("hybrid") ? "your phone" : "security key";
    }
    return platformLabel() ?? (config ? "biometrics" : "security key");
};

/**
 * Whether this browser can offer biometric unlock. Without a built-in
 * authenticator a security key or phone can still do it, so this doesn't
 * require one. It can still fail at setup if the authenticator doesn't support
 * PRF; that is only known once a credential exists.
 */
export const isBiometricAvailable = async (): Promise<boolean> => {
    if (typeof PublicKeyCredential === "undefined" || !navigator.credentials) return false;
    try {
        const getCapabilities = (
            PublicKeyCredential as unknown as {
                getClientCapabilities?: () => Promise<Record<string, boolean | undefined>>;
            }
        ).getClientCapabilities;
        if (getCapabilities) {
            const caps = await getCapabilities.call(PublicKeyCredential);
            // Only trust an explicit "no": a missing entry may just be an older browser
            if (caps["extension:prf"] === false) return false;
        }
        return true;
    } catch {
        return false;
    }
};

/**
 * True when this page is the toolbar popup, which closes as soon as a system
 * prompt such as Windows Hello takes focus.
 */
export const isInToolbarPopup = (): boolean => {
    try {
        return browser.extension.getViews({ type: "popup" }).includes(window);
    } catch {
        return false;
    }
};

/** Turn a WebAuthn failure into something to show the user */
export const describeBiometricError = (e: unknown, config?: BiometricConfig): string => {
    const label = biometricLabel(config);
    if (e instanceof DOMException) {
        switch (e.name) {
            case "NotAllowedError":
                return `${capitalize(label)} was cancelled or timed out.`;
            case "InvalidStateError":
                if (label === "security key" || label === "your phone") {
                    return `This ${label === "your phone" ? "phone" : label} is already set up for Duckey.`;
                }
                return `${capitalize(label)} is already set up for Duckey on this device.`;
            case "SecurityError":
            case "NotSupportedError":
                return `This browser can't use ${label === "security key" ? "a security key" : label} for Duckey.`;
        }
    }
    return e instanceof Error ? e.message : `${capitalize(label)} failed.`;
};

/** Ask the authenticator for the PRF output for this credential and input */
const evaluatePrf = async (
    credentialId: Uint8Array<ArrayBuffer>,
    salt: Uint8Array<ArrayBuffer>,
    transports: AuthenticatorTransport[] | undefined,
    label: string
): Promise<string> => {
    const credential = (await navigator.credentials.get({
        publicKey: {
            challenge: randomBytes(32),
            allowCredentials: [
                transports?.length
                    ? { type: "public-key", id: credentialId, transports }
                    : { type: "public-key", id: credentialId },
            ],
            userVerification: "required",
            timeout: TIMEOUT_MS,
            extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
        },
    })) as PublicKeyCredential | null;
    if (!credential) throw new Error(`${capitalize(label)} returned nothing.`);

    const first = (credential.getClientExtensionResults() as PrfExtensionResults).prf?.results?.first;
    if (!first) throw new Error(cantUnlockMessage(label));
    return toB64(first);
};

/**
 * Create a credential with PRF and get its first output. The browser lets the
 * user pick the device's own authenticator, a security key or a phone. Usually
 * asks twice: once to create, once to read the PRF output, unless the
 * authenticator returns it at creation.
 */
export const createBiometricCredential = async (
    accountName: string
): Promise<BiometricConfig & { prfOutput: string }> => {
    const salt = randomBytes(32);
    const credential = (await navigator.credentials.create({
        publicKey: {
            rp: { name: "Duckey" },
            user: {
                id: randomBytes(16),
                name: accountName || "Duckey",
                displayName: accountName ? `Duckey (${accountName})` : "Duckey",
            },
            challenge: randomBytes(32),
            pubKeyCredParams: [
                { type: "public-key", alg: -7 }, // ES256
                { type: "public-key", alg: -257 }, // RS256, which Windows Hello may need
            ],
            authenticatorSelection: {
                // No attachment, so security keys and phones are offered too
                userVerification: "required",
                residentKey: "discouraged",
                requireResidentKey: false,
            },
            attestation: "none",
            timeout: TIMEOUT_MS,
            extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
        },
    })) as PublicKeyCredential | null;
    if (!credential) throw new Error(`${capitalize(biometricLabel())} returned nothing.`);

    const attachment: BiometricConfig["attachment"] =
        credential.authenticatorAttachment === "platform" || credential.authenticatorAttachment === "cross-platform"
            ? credential.authenticatorAttachment
            : undefined;
    let transports: string[] | undefined;
    try {
        const reported = (credential.response as AuthenticatorAttestationResponse).getTransports?.();
        if (reported?.length) transports = reported;
    } catch {
        // Older browsers; unlock then lets the browser offer every transport
    }
    const config: BiometricConfig = { credentialId: toB64(credential.rawId), prfSalt: toB64(salt), attachment, transports };
    const label = biometricLabel(config);

    const prf = (credential.getClientExtensionResults() as PrfExtensionResults).prf;
    if (!prf || prf.enabled === false) throw new Error(cantUnlockMessage(label));

    const prfOutput = prf.results?.first
        ? toB64(prf.results.first)
        : await evaluatePrf(new Uint8Array(credential.rawId), salt, transports as AuthenticatorTransport[], label);
    return { ...config, prfOutput };
};

/** Verify the user and get the PRF output that unwraps the master key */
export const getBiometricPrfOutput = async (config: BiometricConfig): Promise<string> =>
    evaluatePrf(
        fromB64(config.credentialId),
        fromB64(config.prfSalt),
        // Setups from before security keys were allowed were all the device's own authenticator
        (config.transports ?? (config.attachment ? undefined : ["internal"])) as AuthenticatorTransport[] | undefined,
        biometricLabel(config)
    );
