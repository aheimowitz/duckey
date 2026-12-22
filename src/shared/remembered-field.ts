/**
 * Fields the user told Duckey to always treat as an authenticator code field.
 *
 * A field is described by attributes a site keeps the same between visits,
 * never by its value, the page's text or its address. It is recognized again
 * only when every part of the description is the same.
 */

/** The description of a field, as saved and compared */
export interface FieldFingerprint {
    /** "split" for one box per digit, described by its first box */
    kind: "single" | "split";
    type: string;
    name?: string;
    id?: string;
    testId?: string;
    autocomplete?: string;
    inputMode?: string;
    maxLength?: number;
    /** The form's id, or its name */
    form?: string;
}

/** A field remembered for one exact hostname */
export interface RememberedField extends FieldFingerprint {
    host: string;
    createdAt: number;
}

/** Input types a remembered field can have */
export const REMEMBERABLE_TYPES: ReadonlySet<string> = new Set(["text", "tel", "number", "password"]);

const TEXT_KEYS = ["name", "id", "testId", "autocomplete", "inputMode", "form"] as const;
const MAX_TEXT = 200;

/**
 * Whether an id or name looks made up for one page load ("input28", ":r1:",
 * "mat-input-0", "a8f3e91c"), so it can't be used to find the field again.
 */
export const looksGenerated = (value: string): boolean =>
    /[:«»]/.test(value) ||
    /\d{2,}/.test(value) ||
    /^(?:mat-input|radix|headlessui|react-select|ember|input|field)[-_]?\d+/i.test(value) ||
    value.split(/[^a-z0-9]+/i).some((word) => word.length >= 8 && (word.match(/\d/g)?.length ?? 0) >= 2);

/**
 * Whether a description is specific enough to save. A lone field needs a name,
 * id or test id; a row of digit boxes is already distinctive.
 */
export const isSpecific = (field: FieldFingerprint): boolean =>
    field.kind === "split" || !!(field.name || field.id || field.testId);

/** A string that is the same for two descriptions exactly when they match */
export const fieldKey = (field: FieldFingerprint): string =>
    JSON.stringify([field.kind, field.type, field.maxLength ?? null, ...TEXT_KEYS.map((key) => field[key] ?? null)]);

/**
 * A clean copy of a description sent by a content script, or null if it isn't
 * one that can be saved.
 */
export const parseFingerprint = (value: unknown): FieldFingerprint | null => {
    if (!value || typeof value !== "object") return null;
    const input = value as Record<string, unknown>;
    if (input.kind !== "single" && input.kind !== "split") return null;
    if (typeof input.type !== "string" || !REMEMBERABLE_TYPES.has(input.type)) return null;
    const field: FieldFingerprint = { kind: input.kind, type: input.type };
    for (const key of TEXT_KEYS) {
        const text = input[key];
        if (text === undefined) continue;
        if (typeof text !== "string" || !text || text.length > MAX_TEXT) return null;
        field[key] = text;
    }
    if (input.maxLength !== undefined) {
        if (typeof input.maxLength !== "number" || !Number.isInteger(input.maxLength) || input.maxLength < 0) return null;
        field.maxLength = input.maxLength;
    }
    return isSpecific(field) ? field : null;
};
