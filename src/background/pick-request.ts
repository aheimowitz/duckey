/**
 * Picking a code for a site no code matches yet.
 *
 * This used to happen in the in-page dropdown, but a web page can hide or
 * cover anything it hosts and trick the user into clicking it, so the page
 * could get any code in the vault and link itself to it. Now the in-page
 * button only asks for the toolbar popup, which no page can draw over, and the
 * user picks the code there. The background remembers which frame asked, so
 * the picked code goes to that frame alone, and a site is only linked to a
 * code from the popup.
 *
 * Only one popup may answer a request: the first to ask claims it with a
 * token of its own. Closing that popup leaves the request claimed, so opening
 * the toolbar popup again just shows the codes, and a click copies a code as
 * usual instead of filling and linking it.
 */
import { sessionStore } from "./storage";

export interface PickRequest {
    /** Site of the frame that asked; shown in the popup and linked to the code */
    host: string;
    tabId: number;
    frameId: number;
    /** The asking document, where the browser reports one */
    documentId?: string;
    /** The user asked to always use the field, before the popup opened */
    rememberField?: boolean;
    createdAt: number;
    /** Token of the popup that claimed the request; only it may answer */
    claimedBy?: string;
}

const KEY = "pickRequest";

/** How long after the page asks the popup may still pick for it */
export const PICK_REQUEST_MAX_AGE_MS = 2 * 60 * 1000;

/**
 * Whether a request can still be answered by a popup showing `popupTabId`.
 * `popupTabId` is the tab the toolbar popup is open over, or undefined when
 * the popup runs in its own tab or window (opened as a fallback just now),
 * where there's no page to compare against.
 */
export const isUsablePickRequest = (
    request: PickRequest | undefined,
    now: number,
    popupTabId: number | undefined
): request is PickRequest =>
    !!request &&
    !!request.host &&
    now - request.createdAt >= 0 &&
    now - request.createdAt <= PICK_REQUEST_MAX_AGE_MS &&
    (popupTabId === undefined || popupTabId === request.tabId);

/** A popup's token: random, made once per popup page */
export const isValidPopupToken = (token: unknown): token is string =>
    typeof token === "string" && token.length >= 16 && token.length <= 128;

/**
 * The request claimed for the popup with `token`, or undefined if it can't be.
 * The same popup asking again gets it again; any other popup doesn't.
 */
export const claimPickRequest = (
    request: PickRequest | undefined,
    now: number,
    popupTabId: number | undefined,
    token: unknown
): PickRequest | undefined => {
    if (!isValidPopupToken(token) || !isUsablePickRequest(request, now, popupTabId)) return undefined;
    if (request.claimedBy !== undefined && request.claimedBy !== token) return undefined;
    return { ...request, claimedBy: token };
};

/** Whether the popup with `token` claimed this request and may still answer it */
export const isClaimedBy = (
    request: PickRequest | undefined,
    now: number,
    popupTabId: number | undefined,
    token: unknown
): request is PickRequest =>
    isValidPopupToken(token) && isUsablePickRequest(request, now, popupTabId) && request.claimedBy === token;

export const savePickRequest = (request: PickRequest): Promise<void> => sessionStore.set(KEY, request);

export const loadPickRequest = (): Promise<PickRequest | undefined> => sessionStore.get<PickRequest>(KEY);

export const clearPickRequest = (): Promise<void> => sessionStore.remove(KEY);
