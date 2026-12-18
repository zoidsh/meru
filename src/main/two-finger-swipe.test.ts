import { describe, expect, it } from "vitest";

import { recordedLog } from "#core/log.fake.ts";
import { PAGE_AT_BOTH_EDGES } from "#core/scroll-edge.ts";
import type { ScrollEdge } from "#core/scroll-edge.ts";
import type { SwipePage } from "#core/swipe-gesture.ts";
import type { TabKey } from "#core/tabs.ts";
import type { Rectangle } from "#core/window-bounds.ts";
import { createFakeSwipeGestures } from "#platform/swipe-gesture.fake.ts";

import { createTwoFingerSwipe } from "./two-finger-swipe.ts";

const MAIN = 1;
const OWN = 2;
const SETTINGS = 3;

const handle = (windowId: number) =>
  Buffer.from([windowId, 0, 0, 0, 0, 0, 0, 0]);

const LEFT_PANE: SwipePage<TabKey> = {
  key: { profileId: "p", tabId: "a" },
  id: 11,
  bounds: { x: 100, y: 50, width: 400, height: 600 },
};
const RIGHT_PANE: SwipePage<TabKey> = {
  key: { profileId: "p", tabId: "b" },
  id: 12,
  bounds: { x: 508, y: 50, width: 400, height: 600 },
};
const OWN_PAGE: SwipePage<TabKey> = {
  key: { profileId: "p", tabId: "c" },
  id: 13,
  bounds: { x: 0, y: 40, width: 800, height: 560 },
};

/**
 * A main window split in two panes, a tab's own window and Settings, each
 * page with history both ways and nothing to scroll sideways, unless the
 * test changes that.
 */
const setup = () => {
  const fake = createFakeSwipeGestures();
  const { log, lines } = recordedLog();
  const pages = new Map<number, SwipePage<TabKey>[]>([
    [MAIN, [LEFT_PANE, RIGHT_PANE]],
    [OWN, [OWN_PAGE]],
  ]);
  const world = {
    gone: new Set<number>(),
    noHistory: new Set<string>(),
    edges: new Map<number, ScrollEdge>(),
    mainCovered: false,
    ownCovered: false,
    mainOverlays: [] as Rectangle[],
    ownOverlays: [] as Rectangle[],
  };
  const went: string[] = [];
  const all = [LEFT_PANE, RIGHT_PANE, OWN_PAGE];

  const swipeFeature = createTwoFingerSwipe({
    gestures: fake.gestures,
    windowIdOf: (bytes) => bytes[0],
    mainWindowId: () => MAIN,
    ownWindowTab: (windowId) => (windowId === OWN ? OWN_PAGE.key : undefined),
    pageAt: (windowId, { x, y }) =>
      pages
        .get(windowId)
        ?.find(
          ({ bounds }) =>
            x >= bounds.x &&
            x < bounds.x + bounds.width &&
            y >= bounds.y &&
            y < bounds.y + bounds.height
        ),
    tabOfPage: (id) =>
      world.gone.has(id) ? undefined : all.find((page) => page.id === id)?.key,
    covered: (key) => (key ? world.ownCovered : world.mainCovered),
    overlays: (key) => (key ? world.ownOverlays : world.mainOverlays),
    views: {
      navigation: (key) =>
        key && world.noHistory.has(key.tabId)
          ? { canGoBack: false, canGoForward: false, loading: false }
          : { canGoBack: true, canGoForward: true, loading: false },
      goBack: (key) => {
        went.push(`back ${key?.tabId}`);
      },
      goForward: (key) => {
        went.push(`forward ${key?.tabId}`);
      },
    },
    edge: (id) => world.edges.get(id) ?? PAGE_AT_BOTH_EDGES,
    log,
  });

  swipeFeature.setEnabled(true);

  let gesture = 0;

  /** A gesture's first event, far enough sideways to name its direction. */
  const swipe = (
    windowId: number,
    x: number,
    y: number,
    direction: "left" | "right" = "left"
  ) => {
    gesture += 1;

    return fake.candidate({
      gesture,
      deltaX: direction === "left" ? 5 : -5,
      deltaY: 0,
      window: handle(windowId),
      x,
      y,
    });
  };

  return { fake, world, went, lines, swipe, swipeFeature };
};

describe(createTwoFingerSwipe, () => {
  it("waits on a gesture until it is sideways enough, and leaves a scroll to the page", () => {
    const { fake } = setup();

    expect(
      fake.candidate({
        deltaX: 2,
        deltaY: 0,
        window: handle(MAIN),
        x: 200,
        y: 200,
      })
    ).toBe("pending");
    expect(
      fake.candidate({
        deltaX: 0,
        deltaY: 30,
        window: handle(MAIN),
        x: 200,
        y: 200,
      })
    ).toBe("refuse");
  });

  it("tracks a swipe over the pane under the pointer, not the focused one, with that pane's page and bounds", () => {
    const { swipe } = setup();

    expect(swipe(MAIN, 200, 300)).toStrictEqual({
      id: LEFT_PANE.id,
      bounds: LEFT_PANE.bounds,
      direction: "left",
    });
    expect(swipe(MAIN, 700, 300, "right")).toStrictEqual({
      id: RIGHT_PANE.id,
      bounds: RIGHT_PANE.bounds,
      direction: "right",
    });
  });

  it("takes the page back or forward once a release commits, exactly once, and says how it ended", () => {
    const { fake, went, lines, swipe } = setup();

    swipe(MAIN, 200, 300);
    fake.end(LEFT_PANE.id, "left", true, 1);
    fake.end(LEFT_PANE.id, "left", true, 1);
    swipe(OWN, 300, 300, "right");
    fake.end(OWN_PAGE.id, "right", true, 0.996);

    expect(went).toStrictEqual(["back a", "forward c"]);
    expect(
      lines.filter((line) => line.startsWith("swipe-gesture-ended"))
    ).toStrictEqual([
      "swipe-gesture-ended direction=left committed=true maxProgress=1",
      "swipe-gesture-ended direction=left committed=true maxProgress=1",
      "swipe-gesture-ended direction=right committed=true maxProgress=1",
    ]);
  });

  it("does nothing for a cancel, a page gone since, or an end of another page than it started", () => {
    const { fake, world, went, swipe } = setup();

    swipe(MAIN, 200, 300);
    fake.end(LEFT_PANE.id, "left", false, 0.4);

    swipe(MAIN, 200, 300);
    world.gone.add(LEFT_PANE.id);
    fake.end(LEFT_PANE.id, "left", true, 1);

    swipe(MAIN, 700, 300);
    fake.end(LEFT_PANE.id, "left", true, 1);

    expect(went).toStrictEqual([]);
  });

  it("refuses each swipe main's rule refuses, and logs none of them", () => {
    const { world, swipe, lines } = setup();
    const before = lines.length;
    const kind = (answer: ReturnType<typeof swipe>) =>
      typeof answer === "object" ? "track" : answer;
    const answers: Record<string, string | undefined> = {
      settings: kind(swipe(SETTINGS, 200, 300)),
      stranger: kind(swipe(99, 200, 300)),
      titlebar: kind(swipe(MAIN, 50, 20)),
      gap: kind(swipe(MAIN, 504, 300)),
    };

    world.mainCovered = true;
    answers.underCard = kind(swipe(MAIN, 200, 300));
    answers.ownBesideMainCard = kind(swipe(OWN, 300, 300));
    world.mainCovered = false;

    world.mainOverlays = [{ x: 400, y: 554, width: 416, height: 96 }];
    answers.overToast = kind(swipe(MAIN, 450, 600));
    answers.besideToast = kind(swipe(MAIN, 200, 600));

    world.ownCovered = true;
    answers.underOwnCard = kind(swipe(OWN, 300, 300));
    world.ownCovered = false;
    world.ownOverlays = [{ x: 400, y: 40, width: 400, height: 60 }];
    answers.overFindBar = kind(swipe(OWN, 500, 60));

    world.noHistory.add("a");
    answers.noHistory = kind(swipe(MAIN, 200, 300));

    world.edges.set(RIGHT_PANE.id, {
      canScrollLeft: true,
      canScrollRight: false,
    });
    answers.pageScrollsLeft = kind(swipe(MAIN, 700, 300));
    answers.pageAtRightEnd = kind(swipe(MAIN, 700, 300, "right"));

    expect(answers).toStrictEqual({
      settings: "refuse",
      stranger: "refuse",
      titlebar: "refuse",
      gap: "refuse",
      underCard: "refuse",
      ownBesideMainCard: "track",
      overToast: "refuse",
      besideToast: "track",
      underOwnCard: "refuse",
      overFindBar: "refuse",
      noHistory: "refuse",
      pageScrollsLeft: "refuse",
      pageAtRightEnd: "track",
    });
    expect(lines.slice(before)).toStrictEqual([]);
  });

  it("stops at once when disabled, forgetting a swipe it was tracking, and answers again once enabled", () => {
    const { fake, went, swipe, swipeFeature } = setup();
    swipe(MAIN, 200, 300);
    swipeFeature.setEnabled(false);
    const startedOff = fake.started();
    const answeredOff = swipe(MAIN, 200, 300);

    swipeFeature.setEnabled(true);
    fake.end(LEFT_PANE.id, "left", true, 1);
    const answeredOn = swipe(MAIN, 200, 300);

    expect([startedOff, answeredOff, went, answeredOn]).toStrictEqual([
      false,
      undefined,
      [],
      { id: LEFT_PANE.id, bounds: LEFT_PANE.bounds, direction: "left" },
    ]);
  });

  it("notes a swipe that began while the last was settling in its end's line", () => {
    const { fake, lines } = setup();

    fake.candidate({
      deltaX: 5,
      deltaY: 0,
      window: handle(MAIN),
      x: 200,
      y: 300,
      afterSettling: true,
    });
    fake.end(LEFT_PANE.id, "left", false, 0.123);

    expect(lines.at(-1)).toBe(
      "swipe-gesture-ended direction=left committed=false maxProgress=0.12 afterSettling=true"
    );
  });

  it("refuses rather than throws when answering fails, and says so", () => {
    const fake = createFakeSwipeGestures();
    const { log, lines } = recordedLog();

    createTwoFingerSwipe({
      gestures: fake.gestures,
      windowIdOf: () => {
        throw new Error("gone");
      },
      mainWindowId: () => MAIN,
      ownWindowTab: () => {},
      pageAt: () => {},
      tabOfPage: () => {},
      covered: () => false,
      overlays: () => [],
      views: {
        navigation: () => null,
        goBack: () => {},
        goForward: () => {},
      },
      edge: () => PAGE_AT_BOTH_EDGES,
      log,
    }).setEnabled(true);

    expect(fake.candidate({ deltaX: 5, deltaY: 0 })).toBe("refuse");
    expect(lines[0]).toMatch(/^swipe-gesture-failed error=/u);
  });
});
