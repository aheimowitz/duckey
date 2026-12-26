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
/** Same, when the user opened it themselves from its icon */
const OPENED_SETTLE_MS = 100;
/** Longest wait between checks, which come at random times so a page can't dodge them */
const MAX_CHECK_MS = 200;
/** Longest the page can keep the browser too busy for the checks to run */
const MAX_BUSY_MS = 500;
/** How long the page may keep scrolling after the wheel or the finger stops */
const SCROLL_MS = 250;
/** How many times the menu gets back on top. More would be a fight with another extension's menu */
const MAX_RAISES = 2;

/** Filters that change the colors of the menu but can't hide it */
const HARMLESS_FILTER = /^(none|((grayscale|sepia|saturate|hue-rotate)\([^)]*\)|invert\(1\)| )+)$/;

/** Whether the browser can tell if an element is entirely visible. Chrome can, Firefox can't */
const REPORTS_VISIBILITY = "isVisible" in IntersectionObserverEntry.prototype;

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

/** Whether something is true of the page or of a shadow root in it */
const isInPage = (
    test: (root: Document | ShadowRoot) => boolean,
    root: Document | ShadowRoot = document
): boolean =>
    test(root) ||
    [...root.querySelectorAll("*")].some((element) => {
        const shadow = shadowRootOf(element);
        return !!shadow && isInPage(test, shadow);
    });

/** Whether the page has something in the top layer */
const isTopLayerShared = (host: HTMLElement): boolean =>
    isInPage(
        (root) =>
            [...root.querySelectorAll(TOP_LAYER)].some((element) => element !== host) ||
            // A transition can keep something there after it's closed
            root.getAnimations().some((animation) => (animation as CSSTransition).transitionProperty === "overlay")
    );

/**
 * Whether a page around this frame has the same origin. It could hide the frame
 * and read the code. Any other page can hide it too, but not read it.
 */
const isFramedBySameOrigin = (): boolean => {
    for (let page: Window = window; page !== page.parent; ) {
        page = page.parent;
        try {
            if (page.document) return true;
        } catch {
            // Another origin
        }
    }
    return false;
};

const isOpen = (host: HTMLElement): boolean => host.matches(":is(:popover-open)");

/** Whether a modal dialog the menu isn't in is open. With several, only the top one can be clicked */
const isBehindModal = (host: HTMLElement): boolean =>
    isInPage((root) =>
        [...root.querySelectorAll("dialog:modal")].some((modal) => {
            const { left, top, width, height } = modal.getBoundingClientRect();
            return (
                !modal.contains(host) &&
                root.elementsFromPoint(left + width / 2, top + height / 2).includes(modal)
            );
        })
    );

/**
 * Put the menu above everything on the page, but not above a modal dialog it isn't in:
 * the dialog keeps clicks from the menu, and the menu would only hide its text.
 */
export const raiseMenu = (host: HTMLElement): boolean => {
    // Firefox before 125 has no popovers: picking a code goes through the toolbar popup
    if (!host.isConnected || !host.hasAttribute("popover") || isBehindModal(host)) return false;
    if (isOpen(host)) host.hidePopover();
    host.showPopover();
    return true;
};

/** Whether the page can hide the menu, draw over it or show it differently */
const canBeHidden = (host: HTMLElement): boolean => {
    const zoom = (host as { currentCSSZoom?: number }).currentCSSZoom ?? 1;
    return (
        isFramedBySameOrigin() ||
        host.getAttribute("style") !== menuStyle ||
        !isOpen(host) ||
        // Style sheets can still add these to the menu, over the rest of it
        ["::before", "::after"].some((pseudo) => getComputedStyle(host, pseudo).content !== "none") ||
        // The page's zoom applies to the menu: too small to notice, or too big to recognize
        zoom < 0.5 ||
        zoom > 2 ||
        // In Firefox, a filter on the whole page applies to the top layer too
        (!REPORTS_VISIBILITY &&
            (isTopLayerShared(host) ||
                !HARMLESS_FILTER.test(getComputedStyle(document.documentElement).filter)))
    );
};

/** Whether an element is entirely in the window, not cut off by its edges */
const isInWindow = (element: Element): boolean => {
    const { top, left, bottom, right } = element.getBoundingClientRect();
    return top >= 0 && left >= 0 && bottom <= window.innerHeight && right <= window.innerWidth;
};

/** Watch the menu while it's open. isSettled tells whether a click on one of its items counts */
export const watchMenu = (
    host: HTMLElement,
    menu: Element,
    openedByUser: boolean
): { isSettled: (item: Element) => boolean; stop: () => void } => {
    let checkedAt = performance.now();
    let clearSince = openedByUser ? checkedAt - SETTLE_MS + OPENED_SETTLE_MS : checkedAt;
    let scrolledAt = -SCROLL_MS;
    let place = "";
    let timer = 0;
    let raises = 0;
    let visible = !REPORTS_VISIBILITY;

    const restart = () => {
        clearSince = performance.now();
    };
    // The user scrolling moves the menu too, but they see it
    const noticeMove = () => {
        if (performance.now() - scrolledAt > SCROLL_MS) restart();
    };
    const checkPlace = () => {
        const { x, y } = host.getBoundingClientRect();
        if (place && place !== `${x},${y}`) noticeMove();
        place = `${x},${y}`;
    };
    const onScroll = ({ type, isTrusted }: Event) => {
        if (type === "scroll") checkPlace();
        else if (isTrusted) scrolledAt = performance.now();
    };
    const check = () => {
        const now = performance.now();
        checkPlace();
        if (canBeHidden(host) || now - checkedAt > MAX_BUSY_MS) restart();
        // The modal dialog it was under may be closed now
        if (!isOpen(host)) raiseMenu(host);
        checkedAt = now;
    };
    const schedule = () => {
        timer = window.setTimeout(() => {
            check();
            // Look again now: Chrome's own checks come at regular times
            visibility.unobserve(menu);
            visibility.observe(menu);
            schedule();
        }, Math.random() * MAX_CHECK_MS);
    };

    // Style changes undone between two checks
    const observer = new MutationObserver(noticeMove);
    observer.observe(host, { attributeFilter: ["style"] });
    const visibility = new IntersectionObserver(
        (entries) => {
            if (!REPORTS_VISIBILITY) return;
            visible = entries.every((entry) => (entry as { isVisible?: boolean }).isVisible);
            if (visible) return;
            restart();
            // Something may have opened above the menu, like a notification
            if (isOpen(host) && raises < MAX_RAISES && raiseMenu(host)) raises++;
        },
        { trackVisibility: true, delay: 100 } as IntersectionObserverInit
    );
    visibility.observe(menu);
    const scrollEvents = ["wheel", "touchmove", "scroll"];
    for (const type of scrollEvents) window.addEventListener(type, onScroll, { capture: true, passive: true });
    check();
    schedule();

    return {
        isSettled: (item) => {
            check();
            return visible && performance.now() - clearSince >= SETTLE_MS && isInWindow(item);
        },
        stop: () => {
            clearTimeout(timer);
            observer.disconnect();
            visibility.disconnect();
            for (const type of scrollEvents) window.removeEventListener(type, onScroll, true);
        },
    };
};
