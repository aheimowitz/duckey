/**
 * Page side of remembered fields: describing a field, finding remembered ones
 * on the page, and saving new ones. The background keeps the list and takes
 * the site from the sending frame.
 */
import { sendMessage } from "@shared/browser";
import {
    fieldKey,
    isSpecific,
    looksGenerated,
    REMEMBERABLE_TYPES,
    type FieldFingerprint,
    type RememberedField,
} from "@shared/remembered-field";
import type { MFAFieldDetection } from "@shared/types";
import { findSplitGroups, getVisibleInputs } from "./detector";

/** A name or id to save, or undefined if it's missing or changes between visits */
const stable = (value: string | null | undefined): string | undefined =>
    value && value.length <= 200 && !looksGenerated(value) ? value : undefined;

const describe = (input: HTMLInputElement, kind: FieldFingerprint["kind"]): FieldFingerprint => {
    // getAttribute, since a form's id and name properties can be shadowed by
    // inputs named "id" or "name"
    const form = input.closest("form");
    const field: FieldFingerprint = { kind, type: input.type };
    const parts = {
        name: stable(input.name),
        id: stable(input.id),
        testId: stable(input.getAttribute("data-testid")),
        autocomplete: input.getAttribute("autocomplete")?.toLowerCase().slice(0, 200) || undefined,
        inputMode: input.inputMode || undefined,
        form: stable(form?.getAttribute("id")) ?? stable(form?.getAttribute("name")),
        maxLength: input.maxLength >= 0 ? input.maxLength : undefined,
    };
    return Object.assign(field, Object.fromEntries(Object.entries(parts).filter(([, value]) => value !== undefined)));
};

/** Every field on the page that could be remembered, split boxes as one */
const getCandidates = (): MFAFieldDetection[] => {
    const splits = findSplitGroups();
    const boxes = new Set(splits.flat());
    return [
        ...splits.map(
            (group): MFAFieldDetection => ({ element: group[0]!, confidence: 1, type: "split", splitInputs: group })
        ),
        ...getVisibleInputs()
            .filter((input) => REMEMBERABLE_TYPES.has(input.type) && !boxes.has(input))
            .map((input): MFAFieldDetection => ({ element: input, confidence: 1, type: "single" })),
    ];
};

const keyOf = (detection: MFAFieldDetection): string => fieldKey(describe(detection.element, detection.type));

/** The field, or the whole row of digit boxes, that an input belongs to */
export const detectionForInput = (input: HTMLInputElement): MFAFieldDetection => {
    const group = findSplitGroups().find((boxes) => boxes.includes(input));
    return group
        ? { element: group[0]!, confidence: 1, type: "split", splitInputs: group }
        : { element: input, confidence: 1, type: "single" };
};

/** A field the page says is for signing in with something other than a code */
const SIGN_IN_AUTOCOMPLETE = /\b(?:username|email|current-password|new-password)\b/;

/**
 * What to save for a field, or null if it couldn't be told apart from the
 * other fields on the page, or recognized on the next visit.
 */
export const describeForSaving = (detection: MFAFieldDetection): FieldFingerprint | null => {
    const field = describe(detection.element, detection.type);
    if (!isSpecific(field) || SIGN_IN_AUTOCOMPLETE.test(field.autocomplete ?? "")) return null;
    const key = fieldKey(field);
    const same = getCandidates().filter((candidate) => keyOf(candidate) === key);
    return same.length === 1 && same[0]!.element === detection.element ? field : null;
};

let remembered: Promise<RememberedField[]> | null = null;

/** This site's remembered fields, loaded once until forgetLoadedFields() */
export const loadRememberedFields = (): Promise<RememberedField[]> => {
    if (remembered) return remembered;
    const loading = sendMessage<{ success: boolean; data?: RememberedField[] }>({ type: "GET_SITE_FIELDS" })
        .then((res) => {
            if (!res?.success) throw new Error("Not loaded");
            return res.data ?? [];
        })
        .catch(() => {
            // The background may still be starting: ask again next time
            if (remembered === loading) remembered = null;
            return [];
        });
    remembered = loading;
    return loading;
};

/** Load the list again next time, after it changed */
export const forgetLoadedFields = (): void => {
    remembered = null;
};

/** The remembered field on this page. Skips ones that match several fields. */
export const findRememberedField = (fields: RememberedField[]): MFAFieldDetection | null => {
    if (!fields.length) return null;
    const candidates = getCandidates().map((detection) => ({ detection, key: keyOf(detection) }));
    for (const field of fields) {
        const key = fieldKey(field);
        const matches = candidates.filter((candidate) => candidate.key === key);
        if (matches.length === 1) return { ...matches[0]!.detection, remembered: true };
    }
    return null;
};

/** Save a field for this site. Resolves false if it wasn't saved. */
export const rememberField = async (detection: MFAFieldDetection): Promise<boolean> => {
    const field = describeForSaving(detection);
    if (!field) return false;
    try {
        const res = await sendMessage<{ success: boolean }>({ type: "REMEMBER_FIELD", field });
        forgetLoadedFields();
        return !!res?.success;
    } catch {
        return false;
    }
};
