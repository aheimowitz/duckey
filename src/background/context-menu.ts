/**
 * The extension's right-click menu.
 */
import type Browser from "webextension-polyfill";
import { browser, isFirefox } from "@shared/browser";

// Right-click fallback for fields the MFA detector missed (issue #6): opens the
// in-page code picker on whichever input was right-clicked.
export const FILL_MENU_ID = "duckey-fill-code";
// "Report a problem" entries: on a field, and on the toolbar icon for the page
export const REPORT_FIELD_MENU_ID = "duckey-report-field";
export const REPORT_PAGE_MENU_ID = "duckey-report-page";

let pendingSetup: Promise<void> | null = null;

/**
 * Replace the menu with a fresh one. onInstalled and onStartup can fire
 * together (e.g. a browser start that also updates the extension). Two setups
 * at once would both clear the menu and then both add every item, which fails
 * with "duplicate id", so a call during a setup joins it.
 */
export const createContextMenu = (): Promise<void> => {
    pendingSetup ??= browser.contextMenus
        .removeAll()
        .then(() => {
            browser.contextMenus.create({
                id: FILL_MENU_ID,
                title: "Fill code with Duckey",
                contexts: ["editable"],
            });
            browser.contextMenus.create({
                id: REPORT_FIELD_MENU_ID,
                title: "Report a problem with this field",
                contexts: ["editable"],
            });
            browser.contextMenus.create({
                id: REPORT_PAGE_MENU_ID,
                title: "Report a problem on this page",
                // MV2 Firefox calls the toolbar button "browser_action"
                contexts: [isFirefox() ? "browser_action" : "action"] as Browser.Menus.ContextType[],
            });
        })
        .catch(console.error)
        .finally(() => {
            pendingSetup = null;
        });
    return pendingSetup;
};
