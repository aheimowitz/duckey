const test = require("node:test");
const assert = require("node:assert/strict");
const { createLoader } = require("./load-typescript.cjs");

const TOP_LAYER = /popover-open/;

// Just enough of a page to run the guard, with a clock moved by hand. chrome:
// the browser tells whether the menu is visible, with page.see()
const openMenu = ({ chrome = false, openedByUser = false } = {}) => {
    const page = { now: 0, x: 0, open: true, popovers: true, filter: "none", topLayer: [], shadowTopLayer: [], timers: [],
        animations: [], pseudo: "none", zoom: 1, parent: undefined, raised: 0, modals: [], listeners: {},
        item: { top: 100, left: 100, bottom: 160, right: 400 } };
    const attributes = {};
    const root = (items, others) => ({
        querySelectorAll: (selector) =>
            selector === "dialog:modal" ? page.modals : TOP_LAYER.test(selector) ? items() : others,
        getAnimations: () => page.animations,
        // Only the top modal dialog can be clicked
        elementsFromPoint: () => page.modals.slice(-1),
    });
    const host = {
        getAttribute: (name) => attributes[name] ?? null,
        setAttribute: (name, value) => { attributes[name] = value; },
        getBoundingClientRect: () => ({ x: page.x, y: 0 }),
        isConnected: true,
        hasAttribute: (name) => name === "popover" && page.popovers,
        matches: () => page.open,
        hidePopover: () => { page.open = false; },
        showPopover: () => { page.open = true; page.raised++; },
        get currentCSSZoom() { return page.zoom; },
    };
    const element = { openOrClosedShadowRoot: root(() => page.shadowTopLayer, []) };
    const window = { setTimeout: (callback) => page.timers.push(callback), get parent() { return page.parent ?? window; },
        addEventListener: (type, listener) => { page.listeners[type] = listener; }, removeEventListener: () => {},
        innerWidth: 1000, innerHeight: 700 };
    const guard = createLoader({ "@shared/browser": { browser: {} } }, {
        performance: { now: () => page.now },
        window,
        clearTimeout: () => {},
        document: { ...root(() => [host, ...page.topLayer], [element]), documentElement: {} },
        getComputedStyle: (_element, pseudo) => (pseudo ? { content: page.pseudo } : { filter: page.filter }),
        IntersectionObserverEntry: chrome ? class { get isVisible() { return true; } } : class {},
        IntersectionObserver: class {
            constructor(callback) { page.see = (isVisible) => callback([{ isVisible }]); }
            observe() {}
            unobserve() {}
            disconnect() {}
        },
        MutationObserver: class {
            constructor(callback) { page.mutate = callback; }
            observe() {}
            disconnect() {}
        },
    })("src/content/menuGuard.ts");
    guard.placeMenu(host, 10, 20);
    const watch = guard.watchMenu(host, {}, openedByUser);
    page.see(chrome || undefined);
    const menu = { isSettled: () => watch.isSettled({ getBoundingClientRect: () => page.item }) };
    // Let time pass, with the guard's own checks running every 100 ms
    const wait = (ms) => {
        for (const end = page.now + ms; page.now < end;) {
            page.now += 100;
            page.timers.splice(0).forEach((callback) => callback());
        }
    };
    return { page, host, menu, wait, raise: () => guard.raiseMenu(host) };
};

test("a click on the menu counts once it has been in plain sight for a moment", () => {
    const { menu, wait } = openMenu();
    assert.equal(menu.isSettled(), false);
    wait(400);
    assert.equal(menu.isSettled(), true);
});

const frame = (page, around) => { page.parent = around; around.parent = around; };
const scroll = (page, by, isTrusted = true) => {
    page.listeners.wheel({ type: "wheel", isTrusted });
    page.x += by;
    page.listeners.scroll({ type: "scroll", isTrusted: true });
};

const tampering = {
    "opens something above it": (page) => { page.topLayer = [{}]; },
    "opens something above it in a shadow root": (page) => { page.shadowTopLayer = [{}]; },
    "keeps something closed above it": (page) => { page.animations = [{ transitionProperty: "overlay" }]; },
    "adds content to it": (page) => { page.pseudo = '"Play"'; },
    "shrinks it": (page) => { page.zoom = 0.05; },
    "blows it up": (page) => { page.zoom = 10; },
    "pushes it past the left edge": (page) => { page.item = { ...page.item, left: -280, right: 16 }; },
    "pushes it past the bottom edge": (page) => { page.item = { ...page.item, top: 690, bottom: 750 }; },
    "frames another page of the same origin": (page) => frame(page, { document: {} }),
    "closes it": (page) => { page.open = false; },
    "changes its style": (_page, host) => host.setAttribute("style", "opacity: 0"),
    "changes its style and puts it back": (page) => page.mutate(),
    "moves it": (page) => { page.x = 50; },
    "filters the whole page": (page) => { page.filter = "opacity(0)"; },
    "keeps the browser too busy to check": (page) => { page.now += 1000; },
};
const inFirefox = new Set(["opens something above it", "opens something above it in a shadow root",
    "keeps something closed above it", "filters the whole page"]);
for (const [name, tamper] of Object.entries(tampering)) {
    for (const chrome of inFirefox.has(name) ? [false] : [false, true]) {
        test(`${chrome ? "Chrome" : "Firefox"}: a click on the menu doesn't count when the page ${name}`, () => {
            const { page, host, menu, wait } = openMenu({ chrome });
            wait(400);
            tamper(page, host);
            assert.equal(menu.isSettled(), false);
        });
    }
}

test("something shown above the menu and gone just before the click is noticed", () => {
    const { page, menu, wait } = openMenu();
    wait(400);
    page.topLayer = [{}];
    wait(200);
    page.topLayer = [];
    assert.equal(menu.isSettled(), false);
    wait(400);
    assert.equal(menu.isSettled(), true);
});

test("a quick click counts when the user opened the menu, not when the page did", () => {
    for (const openedByUser of [true, false]) {
        const { page, menu } = openMenu({ chrome: true, openedByUser });
        page.now += 50;
        assert.equal(menu.isSettled(), false);
        page.now += 100;
        assert.equal(menu.isSettled(), openedByUser);
    }
});

test("a click right after the user scrolls counts, not after the page scrolls", () => {
    const { page, menu, wait } = openMenu({ chrome: true });
    wait(400);
    scroll(page, 50);
    assert.equal(menu.isSettled(), true);
    wait(400);
    scroll(page, 50, false);
    assert.equal(menu.isSettled(), false);
});

test("a click counts on a page that keeps the browser busy for 250 ms at a time", () => {
    const { page, menu, wait } = openMenu({ chrome: true });
    wait(100);
    for (let i = 0; i < 4; i++) {
        page.now += 350;
        wait(100);
    }
    assert.equal(menu.isSettled(), true);
});

test("Chrome: a popover of the site doesn't matter unless it covers the menu", () => {
    const { page, menu, wait } = openMenu({ chrome: true });
    page.topLayer = [{}];
    wait(400);
    assert.equal(menu.isSettled(), true);
    // It covers the menu, which gets back on top
    page.see(false);
    assert.equal(page.raised, 1);
    wait(400);
    assert.equal(menu.isSettled(), false);
    page.see(true);
    assert.equal(menu.isSettled(), true);
});

const modal = (isAroundMenu) => ({
    contains: () => isAroundMenu,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 400 }),
});

test("the menu stays under the modal dialog on top, unless it's in it", () => {
    for (const [modals, raised] of [[[false], 0], [[true], 1], [[true, false], 0], [[false, true], 1]]) {
        const { page, raise } = openMenu();
        page.modals = modals.map(modal);
        // Shown again, like when the window gets focus
        raise();
        assert.equal(page.raised, raised, `in the dialogs: ${modals}`);
    }
});

test("Chrome: the menu doesn't get back on top of a modal dialog", () => {
    const { page } = openMenu({ chrome: true });
    page.modals = [modal(false)];
    page.see(false);
    assert.equal(page.raised, 0);
});

test("a menu shown under a modal dialog comes back once it's closed", () => {
    const { page, menu, wait } = openMenu();
    page.open = false;
    page.modals = [modal(false)];
    wait(400);
    assert.equal(page.raised, 0);
    page.modals = [];
    wait(100);
    assert.equal(page.raised, 1);
    assert.equal(menu.isSettled(), false);
    wait(400);
    assert.equal(menu.isSettled(), true);
});

test("browsers without popovers never count a click", () => {
    const { page, menu, wait } = openMenu();
    page.open = page.popovers = false;
    wait(400);
    assert.equal(page.raised, 0);
    assert.equal(menu.isSettled(), false);
});

test("Chrome: the menu doesn't keep fighting with something that also gets back on top", () => {
    const { page } = openMenu({ chrome: true });
    for (let i = 0; i < 10; i++) page.see(false);
    assert.equal(page.raised, 2);
});

test("a click in a frame counts when the pages around it have other origins", () => {
    const { page, menu, wait } = openMenu();
    frame(page, { get document() { throw new Error("cross-origin"); } });
    wait(400);
    assert.equal(menu.isSettled(), true);
});

test("Firefox: only filters that can hide the menu matter", () => {
    for (const [filter, counts] of [["grayscale(1)", true], ["invert(1) hue-rotate(180deg)", true],
        ["invert(0.5)", false], ["grayscale(1) opacity(0)", false], ["brightness(0)", false], ['url("#x")', false]]) {
        const { page, menu, wait } = openMenu();
        page.filter = filter;
        wait(400);
        assert.equal(menu.isSettled(), counts, filter);
    }
});
