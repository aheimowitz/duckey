/**
 * Content script entry point.
 * Detects MFA fields and shows autofill popup.
 */
import type Browser from "webextension-polyfill";
import { canAutomaticallyFill } from "@shared/autofill-policy";
import { browser, sendMessage } from "@shared/browser";
import type {
    AutofillAuthState,
    AutofillCode,
    ExtensionSettings,
    MFAFieldDetection,
    PageReportResponse,
} from "@shared/types";
import { canAutoFill, fillCode, recordAutoFill } from "./autofill";
import { claimReportSuggestion } from "./reportSuggestions";
import { getBestMFAField, getDeliveryHint } from "./detector";
import { collectPageReport } from "./report";
import { getSuggestionTarget, noteDuckeyFill, startMissDetection } from "./missDetector";
import { hidePopup, hideReportSuggestion, showPopup } from "./popup";
import {
    describeForSaving,
    detectionForInput,
    findRememberedField,
    forgetLoadedFields,
    loadRememberedFields,
    rememberField,
} from "./rememberedFields";
import "./styles.css";

let currentDetection: MFAFieldDetection | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let hasShownPopup = false;
let lastUrl = window.location.href;
let validationInterval: ReturnType<typeof setInterval> | null = null;
// Incremented per render so a slow, outdated state fetch can't overwrite a newer one
let renderSeq = 0;
// Input the user last right-clicked, for the "Fill code with Duckey" menu item
let contextMenuTarget: HTMLInputElement | null = null;
// The picker was requested while locked; open it once the vault is unlocked
let pendingPickerOpen = false;

/**
 * Reset state and hide popup when navigation occurs.
 */
const resetState = (): void => {
    hidePopup();
    hideReportSuggestion();
    hasShownPopup = false;
    currentDetection = null;
    pendingPickerOpen = false;
};

/**
 * Check if the current detection is still valid (element in DOM and visible).
 */
const isDetectionValid = (): boolean => {
    if (!currentDetection?.element) return false;

    const element = currentDetection.element;

    // Check if element is still in the DOM (isConnected also covers shadow roots)
    if (!element.isConnected) return false;

    // Check if element is still visible
    if (!element.offsetParent && element.style.display !== "fixed") return false;

    return true;
};

/**
 * Fill a code and submit only if "Auto-submit forms" is on. The setting is
 * read at fill time so changing it in Settings applies without a reload. If
 * it can't be read, the form is not submitted.
 */
const fillRespectingSettings = async (
    detection: MFAFieldDetection,
    code: string,
    userInitiated = true
): Promise<void> => {
    let autoSubmit = false;
    try {
        const res = await sendMessageWithRetry<{ success: boolean; data?: ExtensionSettings }>({
            type: "GET_SETTINGS",
        });
        // Automatic actions stay HTTPS-only, submitting included
        autoSubmit = canAutomaticallyFill(window.location.href, res?.data?.autoSubmit);
    } catch {
        // Settings unavailable: fill without submitting
    }
    fillCode(detection, code, autoSubmit, userInitiated);
    noteDuckeyFill(detection);
};

/**
 * Send message with retry logic for MV3 service worker wake-up.
 */
async function sendMessageWithRetry<T>(
    message: Parameters<typeof sendMessage>[0],
    retries = 2
): Promise<T | null> {
    try {
        return await sendMessage<T>(message);
    } catch (error) {
        // Check if it's a connection error (service worker not ready)
        const errorMessage = error instanceof Error ? error.message : String(error);
        if (errorMessage.includes("Could not establish connection") ||
            errorMessage.includes("Receiving end does not exist")) {
            if (retries > 0) {
                // Wait a bit for service worker to wake up
                await new Promise<void>(r => setTimeout(r, 100));
                return sendMessageWithRetry<T>(message, retries - 1);
            }
            // Silently fail after retries - extension might not be ready
            return null;
        }
        throw error;
    }
}

/**
 * Fetch current state from the background and (re)render the icon for the
 * existing currentDetection. Used both for the initial render and for refreshes
 * triggered by auth state changes.
 */
const renderIconForCurrentDetection = async (openPicker = false): Promise<void> => {
    if (!currentDetection) return;
    const seq = ++renderSeq;

    try {
        const settingsResponse = await sendMessageWithRetry<{
            success: boolean;
            data?: ExtensionSettings;
        }>({ type: "GET_SETTINGS" });

        const settings = settingsResponse?.data;
        // An explicit picker request (context menu) overrides the icon setting
        if (settings && !settings.showAutofillIcon && !openPicker && !pendingPickerOpen) {
            hidePopup();
            return;
        }

        // The background works out the site from this frame
        const response = await sendMessageWithRetry<{
            success: boolean;
            data?: { codes: AutofillCode[]; authState?: AutofillAuthState };
            error?: string;
        }>({ type: "GET_AUTOFILL_CODES" });

        if (seq !== renderSeq || !currentDetection) return;

        const matches = response?.data?.codes || [];
        const authState = response?.data?.authState;
        // The user's setting and the HTTPS rule stay separate: the setting alone
        // decides whether the list opens by itself, the rule only blocks filling
        const autoFillSingleMatch = settings?.autoFillSingleMatch ?? false;
        // A remembered field can also be the site's SMS or email code field, so
        // it isn't filled by itself while the page says a code was sent
        const { remembered, manual } = currentDetection;
        const autoFillAllowed =
            canAutomaticallyFill(window.location.href, true) &&
            !(remembered && getDeliveryHint(currentDetection.element) !== null);
        const isAuthenticated = !authState || (authState.isLoggedIn && authState.isUnlocked);
        const openOnShow = openPicker || (pendingPickerOpen && isAuthenticated);
        pendingPickerOpen = (openPicker || pendingPickerOpen) && !isAuthenticated;
        // On a field Duckey missed, the picker can also remember it
        const canRemember = openOnShow && !!manual && describeForSaving(currentDetection) !== null;

        // For split-input detections (one digit per box), anchor the icon to
        // the LAST input and place it outside since the individual boxes are
        // too narrow for an inset icon.
        const isSplit = currentDetection.type === "split" && !!currentDetection.splitInputs?.length;
        const anchorElement = isSplit
            ? currentDetection.splitInputs![currentDetection.splitInputs!.length - 1]!
            : currentDetection.element;
        const placement: "inside" | "outside" = isSplit ? "outside" : "inside";

        // Auto-fill would fill a lone match but is paused (the field keeps
        // getting refilled): offer to report it, if this site may be asked
        const autoFillPaused = !canAutoFill();
        const suggestPausedReport =
            autoFillPaused &&
            !openOnShow &&
            isAuthenticated &&
            autoFillSingleMatch &&
            autoFillAllowed &&
            matches.length === 1 &&
            (await claimReportSuggestion());
        if (seq !== renderSeq || !currentDetection) return;

        showPopup(matches, (otp: string, userInitiated = true, remember = false) => {
            if (!currentDetection) return;
            // Before filling, since filling can submit the form
            if (remember) void rememberCurrentField();
            // Cap automatic fills so a wrongly detected field isn't refilled forever
            if (!userInitiated && !recordAutoFill()) return;
            void fillRespectingSettings(currentDetection, otp, userInitiated);
        }, anchorElement, autoFillSingleMatch, authState, {
            placement,
            openOnShow,
            // Open the list instead, so the choice to remember the field shows
            autoFillAllowed: autoFillAllowed && !canRemember,
            canRemember,
            autoFillPaused,
            suggestPausedReport,
            hideCodes: settings?.hideCodes ?? false,
        });
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        if (errorMessage.includes("Could not establish connection") ||
            errorMessage.includes("Receiving end does not exist") ||
            errorMessage.includes("Extension context invalidated")) {
            return;
        }
        console.error("[Ente Auth] Error rendering autofill icon:", error);
    }
};

/** Remember the field the user picked by hand, for the next visit */
const rememberCurrentField = async (): Promise<void> => {
    const detection = currentDetection;
    if (!detection?.manual || !(await rememberField(detection))) return;
    detection.manual = false;
    detection.remembered = true;
};

/**
 * Check for MFA fields and show popup if matches found.
 */
const checkForMFAFields = async (): Promise<void> => {
    // Don't check again if we've already shown a popup this page load, except
    // for a remembered field that turns up after another one was detected
    const isSettled = () => hasShownPopup && (!currentDetection || !!currentDetection.remembered || !!currentDetection.manual);
    if (isSettled()) return;

    const fields = await loadRememberedFields();
    // The user may have picked a field while the list loaded
    if (isSettled()) return;

    // Fields the user told Duckey to use come before detected ones
    const detection = findRememberedField(fields) ?? (hasShownPopup ? null : getBestMFAField());
    if (!detection) return;

    currentDetection = detection;
    await renderIconForCurrentDetection();
    hasShownPopup = true;
};

/**
 * Re-render the icon (preserving the existing detection) when auth state
 * changes — e.g. the user just logged in or unlocked from the popup/tab.
 */
const refreshIcon = (): void => {
    if (!currentDetection || !isDetectionValid()) return;
    void renderIconForCurrentDetection();
};

/**
 * Debounced check for MFA fields. Pass immediate=true for direct user
 * interactions (focus) where the debounce delay would be felt as lag.
 */
const debouncedCheck = (immediate = false): void => {
    if (debounceTimer) {
        clearTimeout(debounceTimer);
    }
    if (immediate) {
        void checkForMFAFields();
    } else {
        debounceTimer = setTimeout(checkForMFAFields, 200);
    }
};

/**
 * Open the code picker on the input the user right-clicked, for fields the
 * detector missed or picked wrongly.
 */
const openPickerAtContextTarget = (): void => {
    const target = contextMenuTarget;
    if (!target || !target.isConnected) return;

    // Keep a split detection if the click landed on one of its boxes
    const inDetectedSplit = currentDetection?.splitInputs?.includes(target);
    if (!inDetectedSplit && currentDetection?.element !== target) {
        currentDetection = { ...detectionForInput(target), manual: true };
    }
    // Stop automatic detection from replacing the user's choice
    hasShownPopup = true;
    void renderIconForCurrentDetection(true);
};

/**
 * Handle messages from the background script.
 */
const handleMessage = (
    message: unknown,
    _sender: Browser.Runtime.MessageSender,
    sendResponse: (response: unknown) => void
): boolean => {
    const msg = message as {
        type?: string;
        code?: string;
        host?: string;
        remember?: boolean;
        target?: "context" | "prompt" | "none";
    };
    if (msg.type === "FILL_OTP" && msg.code && currentDetection) {
        // A code picked in the toolbar popup is for one site: don't fill it
        // if this frame has since moved to another
        if (msg.host !== undefined && msg.host !== window.location.hostname) {
            sendResponse({ success: false });
            return false;
        }
        // Remembering the code for this site covers a field picked by hand too
        if (msg.remember) void rememberCurrentField();
        void fillRespectingSettings(currentDetection, msg.code);
        sendResponse({ success: true });
    } else if (msg.type === "FILL_OTP") {
        // No code field here anymore
        sendResponse({ success: false });
    } else if (msg.type === "AUTH_STATE_CHANGED" || msg.type === "SITE_CODES_CHANGED") {
        // Sent by the background on login / unlock / lock / logout (issue #22),
        // and when the codes a site gets change (a site linked in the popup)
        refreshIcon();
    } else if (msg.type === "REMEMBERED_FIELDS_CHANGED") {
        // One was removed in Settings: detect again without it
        forgetLoadedFields();
        if (currentDetection?.remembered) {
            resetState();
            debouncedCheck();
        }
    } else if (msg.type === "OPEN_PICKER_AT_CONTEXT_TARGET") {
        openPickerAtContextTarget();
    } else if (msg.type === "COLLECT_PAGE_REPORT") {
        const target =
            msg.target === "context"
                ? contextMenuTarget?.isConnected ? contextMenuTarget : null
                : msg.target === "prompt"
                  ? getSuggestionTarget()
                  : null;
        // Send errors back rather than throwing, so the report can say Duckey
        // hit an error here instead of looking like it isn't running
        try {
            sendResponse(collectPageReport(target));
        } catch (error) {
            const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
            sendResponse({ error: message } satisfies PageReportResponse);
        }
    }
    return false;
};

/**
 * Initialize the content script.
 */
const init = (): void => {
    console.log("Ente Auth content script initialized");

    // Listen for messages from background
    browser.runtime.onMessage.addListener(
        handleMessage as Parameters<typeof browser.runtime.onMessage.addListener>[0]
    );

    // Auth state changes (login / unlock / lock / logout) arrive as
    // AUTH_STATE_CHANGED from the background. Nothing listens to
    // storage.onChanged here: its events carry the changed values into this
    // page's process.

    // Offer to report fields Duckey missed or picked wrongly
    startMissDetection(
        () => currentDetection,
        // Attached without a new icon: the user has already entered a code
        (detection) => {
            hidePopup();
            currentDetection = { ...detection, remembered: true };
            hasShownPopup = true;
        }
    );

    // Initial check
    debouncedCheck();

    // Watch for DOM changes that might indicate new MFA fields
    const observer = new MutationObserver((mutations) => {
        // Check if any mutations might have added input fields
        const hasRelevantChanges = mutations.some((mutation) => {
            if (mutation.type === "childList") {
                return Array.from(mutation.addedNodes).some(
                    (node) =>
                        node instanceof HTMLElement &&
                        (node.tagName === "INPUT" ||
                            !!node.querySelector?.("input") ||
                            // Custom elements may render their inputs into a
                            // shadow root, out of querySelector's reach
                            node.tagName.includes("-") ||
                            !!node.shadowRoot)
                );
            }
            // Attribute changes on inputs (e.g. type flipping from hidden to
            // text, or an input being un-hidden) can reveal MFA fields, and so
            // can un-hiding a wrapper around one ("Use authenticator app
            // instead" toggling a hidden div).
            if (mutation.type === "attributes") {
                const target = mutation.target;
                if (target instanceof HTMLInputElement) return true;
                return !hasShownPopup && target instanceof HTMLElement && !!target.querySelector("input");
            }
            return false;
        });

        if (hasRelevantChanges) {
            debouncedCheck();
        }
    });

    observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["type", "style", "class", "hidden"],
    });

    // Also check on focus events (for SPAs that show forms dynamically).
    // Immediate check (no debounce) since this is a direct user interaction.
    document.addEventListener(
        "focusin",
        (e) => {
            // composedPath() reaches inputs inside open shadow roots, which
            // event.target retargets to their host
            if (e.composedPath()[0] instanceof HTMLInputElement && !hasShownPopup) {
                debouncedCheck(true);
            }
        },
        true
    );

    // Remember the right-clicked input for the context menu. composedPath()
    // reaches inputs inside open shadow roots, which event.target hides.
    document.addEventListener(
        "contextmenu",
        (e) => {
            const target = e.composedPath()[0];
            contextMenuTarget = target instanceof HTMLInputElement ? target : null;
        },
        true
    );

    // Re-check auth state when the user comes back to this tab, e.g. after
    // logging in from the login tab or toolbar popup
    window.addEventListener("focus", refreshIcon);

    // Clean up popup when navigating away
    window.addEventListener("beforeunload", () => {
        hidePopup();
    });

    // Handle SPA navigation via browser back/forward buttons
    window.addEventListener("popstate", () => {
        resetState();
        debouncedCheck();
    });

    // Start validation interval to detect URL changes and element removal
    // This catches SPA navigation via pushState/replaceState and dynamic DOM changes
    if (validationInterval) {
        clearInterval(validationInterval);
    }
    validationInterval = setInterval(() => {
        const currentUrl = window.location.href;

        // Check if URL changed (SPA navigation)
        if (currentUrl !== lastUrl) {
            lastUrl = currentUrl;
            resetState();
            debouncedCheck();
            return;
        }

        // Check if the detected element is still valid
        if (hasShownPopup && !isDetectionValid()) {
            resetState();
            debouncedCheck();
        }
    }, 500);
};

// Initialize when DOM is ready
if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
} else {
    init();
}
