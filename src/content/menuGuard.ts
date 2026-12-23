/**
 * Keeps a page from hiding the in-page menu, or drawing over it, to trick the
 * user into clicking a code.
 *
 * Like Bitwarden's inline menu, it's a popover: the browser draws it in its top
 * layer, out of reach of the page's z-index, opacity and clipping. What a page
 * can still do is watched for here, and a click on a code only counts once the
 * menu has been left alone for a moment.
 */
import { browser } from "@shared/browser";

/** How long the menu must have been in plain sight, and still, before a click counts */
const SETTLE_MS = 300;
/** Longest wait between checks, which come at random times so a page can't dodge them */
const MAX_CHECK_MS = 200;

/** What the browser draws in its top layer. :is() skips the ones it doesn't know */
const TOP_LAYER = ":is(:modal, :popover-open, :fullscreen, :active-view-transition, select:open)";

let menuStyle = "";

/** Place the menu in the document. "!important" keeps page style sheets off it */
export const placeMenu = (host: HTMLElement, top: number, left: number): void => {
    menuStyle =
        // z-index is for Firefox before 125, which has no top layer for popovers
        `all: initial !important; position: absolute !important; z-index: 2147483647 !important; ` +
        `top: ${top}px !important; left: ${left}px !important;`;
    if (host.getAttribute("style") !== menuStyle) host.setAttribute("style", menuStyle);
};

/** An element's shadow root. Extensions can get closed ones too */
const shadowRootOf = (element: Element): ShadowRoot | null => {
    // Firefox has it as a property, Chrome as an API for HTML elements
    if ("openOrClosedShadowRoot" in element) return element.openOrClosedShadowRoot as ShadowRoot | null;
    const { dom } = browser as { dom?: { openOrClosedShadowRoot(element: Element): ShadowRoot | null } };
    return element instanceof HTMLElement && dom ? dom.openOrClosedShadowRoot(element) : null;
};

/** Whether the page has something in the top layer, inside shadow roots too */
const isTopLayerShared = (root: Document | ShadowRoot, host: HTMLElement): boolean =>
    [...root.querySelectorAll(TOP_LAYER)].some((element) => element !== host) ||
    // A transition can keep something there after it's closed
    root.getAnimations().some((animation) => (animation as CSSTransition).transitionProperty === "overlay") ||
    [...root.querySelectorAll("*")].some((element) => {
        const shadow = shadowRootOf(element);
        return !!shadow && isTopLayerShared(shadow, host);
    });

/** Whether the page can hide the menu, draw over it or show it differently */
const canBeHidden = (host: HTMLElement): boolean => {
    const zoom = (host as { currentCSSZoom?: number }).currentCSSZoom ?? 1;
    return (
        // The page around a frame can hide all of it, and the frame can't tell
        window !== window.top ||
        host.getAttribute("style") !== menuStyle ||
        !host.matches(":is(:popover-open)") ||
        isTopLayerShared(document, host) ||
        // Style sheets can still add these to the menu, over the rest of it
        ["::before", "::after"].some((pseudo) => getComputedStyle(host, pseudo).content !== "none") ||
        // The page's zoom applies to the menu: too small to notice, or too big to recognize
        zoom < 0.5 ||
        zoom > 2 ||
        // In Firefox, a filter on the whole page applies to the top layer too
        getComputedStyle(document.documentElement).filter !== "none"
    );
};

/** Whether an element is entirely in the window, not cut off by its edges */
const isInWindow = (element: Element): boolean => {
    const { top, left, bottom, right } = element.getBoundingClientRect();
    return top >= 0 && left >= 0 && bottom <= window.innerHeight && right <= window.innerWidth;
};

/** Watch the menu while it's open. isSettled tells whether a click on one of its items counts */
export const watchMenu = (host: HTMLElement): { isSettled: (item: Element) => boolean; stop: () => void } => {
    let clearSince = performance.now();
    let checkedAt = clearSince;
    let place = "";
    let timer = 0;

    const check = () => {
        const now = performance.now();
        const { x, y } = host.getBoundingClientRect();
        const newPlace = `${x},${y}`;
        if (
            newPlace !== place ||
            canBeHidden(host) ||
            // The page kept the browser too busy for the checks to run
            now - checkedAt > SETTLE_MS
        ) {
            clearSince = now;
        }
        checkedAt = now;
        place = newPlace;
    };
    const schedule = () => {
        timer = window.setTimeout(() => {
            check();
            schedule();
        }, Math.random() * MAX_CHECK_MS);
    };
    // Style changes undone between two checks
    const observer = new MutationObserver(() => {
        clearSince = performance.now();
    });
    observer.observe(host, { attributeFilter: ["style"] });
    check();
    schedule();

    return {
        isSettled: (item) => {
            check();
            return performance.now() - clearSince >= SETTLE_MS && isInWindow(item);
        },
        stop: () => {
            clearTimeout(timer);
            observer.disconnect();
        },
    };
};
