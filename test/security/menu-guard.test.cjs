const test = require("node:test");
const assert = require("node:assert/strict");
const { createLoader } = require("./load-typescript.cjs");

const TOP_LAYER = /popover-open/;

// Just enough of a page to run the guard, with a clock moved by hand
const openMenu = () => {
    const page = { now: 0, x: 0, open: true, filter: "none", topLayer: [], shadowTopLayer: [], timers: [],
        animations: [], pseudo: "none", zoom: 1, top: undefined,
        item: { top: 100, left: 100, bottom: 160, right: 400 } };
    const attributes = {};
    const root = (items, others) => ({
        querySelectorAll: (selector) => (TOP_LAYER.test(selector) ? items() : others),
        getAnimations: () => page.animations,
    });
    const host = {
        getAttribute: (name) => attributes[name] ?? null,
        setAttribute: (name, value) => { attributes[name] = value; },
        getBoundingClientRect: () => ({ x: page.x, y: 0 }),
        matches: () => page.open,
        get currentCSSZoom() { return page.zoom; },
    };
    const element = { openOrClosedShadowRoot: root(() => page.shadowTopLayer, []) };
    const window = { setTimeout: (callback) => page.timers.push(callback), get top() { return page.top ?? window; },
        innerWidth: 1000, innerHeight: 700 };
    const guard = createLoader({ "@shared/browser": { browser: {} } }, {
        performance: { now: () => page.now },
        window,
        clearTimeout: () => {},
        document: { ...root(() => [host, ...page.topLayer], [element]), documentElement: {} },
        getComputedStyle: (_element, pseudo) => (pseudo ? { content: page.pseudo } : { filter: page.filter }),
        MutationObserver: class {
            constructor(callback) { page.mutate = callback; }
            observe() {}
            disconnect() {}
        },
    })("src/content/menuGuard.ts");
    guard.placeMenu(host, 10, 20);
    const watch = guard.watchMenu(host);
    const menu = { isSettled: () => watch.isSettled({ getBoundingClientRect: () => page.item }) };
    // Let time pass, with the guard's own checks running every 100 ms
    const wait = (ms) => {
        for (const end = page.now + ms; page.now < end;) {
            page.now += 100;
            page.timers.splice(0).forEach((callback) => callback());
        }
    };
    return { page, host, menu, wait };
};

test("a click on the menu counts once it has been in plain sight for a moment", () => {
    const { menu, wait } = openMenu();
    assert.equal(menu.isSettled(), false);
    wait(400);
    assert.equal(menu.isSettled(), true);
});

const tampering = {
    "opens something above it": (page) => { page.topLayer = [{}]; },
    "opens something above it in a shadow root": (page) => { page.shadowTopLayer = [{}]; },
    "keeps something closed above it": (page) => { page.animations = [{ transitionProperty: "overlay" }]; },
    "adds content to it": (page) => { page.pseudo = '"Play"'; },
    "shrinks it": (page) => { page.zoom = 0.05; },
    "blows it up": (page) => { page.zoom = 10; },
    "pushes it past the left edge": (page) => { page.item = { ...page.item, left: -280, right: 16 }; },
    "pushes it past the bottom edge": (page) => { page.item = { ...page.item, top: 690, bottom: 750 }; },
    "is in a frame": (page) => { page.top = {}; },
    "closes it": (page) => { page.open = false; },
    "changes its style": (_page, host) => host.setAttribute("style", "opacity: 0"),
    "changes its style and puts it back": (page) => page.mutate(),
    "moves it": (page) => { page.x = 50; },
    "filters the whole page": (page) => { page.filter = "opacity(0)"; },
    "keeps the browser too busy to check": (page) => { page.now += 1000; },
};
for (const [name, tamper] of Object.entries(tampering)) {
    test(`a click on the menu doesn't count when the page ${name}`, () => {
        const { page, host, menu, wait } = openMenu();
        wait(400);
        tamper(page, host);
        assert.equal(menu.isSettled(), false);
    });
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
