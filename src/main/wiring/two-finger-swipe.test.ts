import path from "node:path";

import { describe, expect, it } from "vitest";

import { recordedLog } from "#core/log.fake.ts";
import type { Overlay } from "#core/overlay.ts";
import { PAGE_AT_BOTH_EDGES } from "#core/scroll-edge.ts";
import { SWIPE_TUNING } from "#core/swipe-gesture.ts";
import { createFakeSwipeGestures } from "#platform/swipe-gesture.fake.ts";
import type { SwipeGestures } from "#platform/swipe-gesture.ts";
import { createSwipeGestures } from "#platform/swipe-gesture.ts";

import { wireTwoFingerSwipe } from "./two-finger-swipe.ts";

const MAIN = 1;
const OWN = 2;
const OWN_TAB = { profileId: "p", tabId: "c" };
const AREA = { x: 0, y: 40, width: 1000, height: 700 };

/**
 * The main window, whose page fills its page area, and a tab's own window,
 * as the wiring reads them; each window's handle is its id in its first
 * byte.
 */
const wire = (
  load?: () => SwipeGestures | undefined,
  { swipeNavigation = true } = {}
) => {
  const fake = createFakeSwipeGestures();
  let on = swipeNavigation;
  let changed: (() => void) | undefined;
  const { log, lines } = recordedLog();
  const world: {
    overlay: Overlay | undefined;
    overlayBounds: typeof AREA | undefined;
    card: boolean;
    find: typeof AREA | undefined;
  } = {
    overlay: undefined,
    overlayBounds: undefined,
    card: false,
    find: undefined,
  };

  wireTwoFingerSwipe({
    log,
    load: load ?? (() => fake.gestures),
    windowIdOf: (handle) => handle[0],
    shell: { window: { host: { hostId: MAIN } } },
    ownWindows: {
      tabOfWindow: (windowId) => (windowId === OWN ? OWN_TAB : undefined),
      findBounds: () => world.find,
      cardContentsId: () => (world.card ? 9 : undefined),
    },
    views: {
      navigation: () => ({
        canGoBack: true,
        canGoForward: true,
        loading: false,
      }),
      goBack: () => {},
      goForward: () => {},
      pageAt: (windowId) =>
        windowId === MAIN
          ? { key: { profileId: "p", tabId: "a" }, id: 11, bounds: AREA }
          : { key: OWN_TAB, id: 13, bounds: AREA },
      tabOfPage: () => {},
    },
    overlays: {
      current: () => world.overlay,
      viewBounds: () => world.overlayBounds,
    },
    scrollEdges: { of: () => PAGE_AT_BOTH_EDGES },
    settings: {
      get: () => on,
      onChange: (_key, listener) => {
        changed = listener;
      },
    },
  });

  let gesture = 0;
  const swipe = (windowId: number, x: number, y: number) => {
    gesture += 1;

    return fake.candidate({
      gesture,
      deltaX: 5,
      deltaY: 0,
      window: Buffer.from([windowId, 0, 0, 0, 0, 0, 0, 0]),
      x,
      y,
    });
  };

  const turn = (next: boolean) => {
    on = next;
    changed?.();
  };

  return { fake, lines, world, swipe, turn };
};

const TRACKED = { id: 11, bounds: AREA, direction: "left" };

describe(wireTwoFingerSwipe, () => {
  it("starts the addon with the tuning it needs and says it is ready", () => {
    const { fake, lines } = wire();

    expect(fake.started()).toBeTruthy();
    expect(fake.tuning()).toStrictEqual(SWIPE_TUNING);
    expect(lines).toStrictEqual(["swipe-gestures-ready trackingEnabled=true"]);
  });

  it("starts the addon only while Swipe between pages is on, stopping and starting it again as it changes", () => {
    const { fake, turn } = wire(undefined, { swipeNavigation: false });
    const atLaunch = fake.started();

    turn(true);
    const turnedOn = fake.started();

    turn(false);

    expect([atLaunch, turnedOn, fake.started()]).toStrictEqual([
      false,
      true,
      false,
    ]);
  });

  it("starts nothing where the platform has no two-finger swipe", () => {
    for (const platform of ["win32", "linux"] as const) {
      const { lines } = wire(() => createSwipeGestures(platform));

      expect(lines).toStrictEqual([]);
    }
  });

  it("goes on without the gesture when the addon does not load", () => {
    const { lines } = wire(() =>
      createSwipeGestures("darwin", path.join(import.meta.dirname, "none"))
    );

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^swipe-gestures-unavailable error=/u);
  });

  it("leaves the main window's page alone under a card, and beside a toast only over the toast", () => {
    const { world, swipe } = wire();

    expect(swipe(MAIN, 500, 400)).toStrictEqual(TRACKED);

    world.overlay = { kind: "inbox" };
    world.overlayBounds = AREA;

    expect(swipe(MAIN, 500, 400)).toBe("refuse");

    world.overlay = { kind: "toast", message: "message-sent" };
    world.overlayBounds = { x: 584, y: 644, width: 416, height: 96 };

    expect(swipe(MAIN, 700, 700)).toBe("refuse");
    expect(swipe(MAIN, 500, 400)).toStrictEqual(TRACKED);
  });

  it("leaves a tab's own window's page alone under its card, and over its find bar alone", () => {
    const { world, swipe } = wire();

    expect(swipe(OWN, 500, 400)).toStrictEqual({ ...TRACKED, id: 13 });

    world.card = true;

    expect(swipe(OWN, 500, 400)).toBe("refuse");

    world.card = false;
    world.find = { x: 600, y: 40, width: 400, height: 60 };

    expect(swipe(OWN, 700, 60)).toBe("refuse");
    expect(swipe(OWN, 500, 400)).toStrictEqual({ ...TRACKED, id: 13 });
  });

  it("refuses a window that is neither the main window nor a tab's own", () => {
    const { swipe } = wire();

    expect(swipe(3, 500, 400)).toBe("refuse");
  });
});
