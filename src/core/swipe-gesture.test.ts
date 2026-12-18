import { describe, expect, it } from "vitest";

import { PAGE_AT_BOTH_EDGES } from "./scroll-edge.ts";
import {
  decideSwipeStart,
  parseSwipePreview,
  recognizeSwipe,
  SWIPE_START,
  SWIPE_TUNING,
  swipeBubbleLayout,
} from "./swipe-gesture.ts";
import type {
  SwipeAccumulator,
  SwipeRecognition,
  SwipeStart,
} from "./swipe-gesture.ts";

/** What each event of a gesture, from its Began, is recognized as. */
const run = (events: readonly [number, number][]) => {
  let state: SwipeAccumulator = SWIPE_START;
  const recognitions: SwipeRecognition[] = [];

  for (const [deltaX, deltaY] of events) {
    const next = recognizeSwipe(state, { deltaX, deltaY });

    ({ state } = next);
    recognitions.push(next.recognition);
  }

  return { state, recognitions };
};

describe(recognizeSwipe, () => {
  it("keeps a gesture pending while it has gone less than 3 points sideways", () => {
    expect(run([[2, 0]]).recognitions).toStrictEqual(["pending"]);
    expect(
      run([
        [-1, 0],
        [-1, 0],
      ]).recognitions
    ).toStrictEqual(["pending", "pending"]);
  });

  it("keeps it pending while it has gone no more sideways than up or down", () => {
    expect(run([[3, 3]]).recognitions).toStrictEqual(["pending"]);
    expect(run([[-3, -3]]).recognitions).toStrictEqual(["pending"]);
  });

  it("recognizes one that went far enough sideways and more sideways than up or down", () => {
    expect(run([[4, 1]]).recognitions).toStrictEqual([{ direction: "left" }]);
    expect(
      run([
        [2, 1],
        [2, 0],
      ]).recognitions
    ).toStrictEqual(["pending", { direction: "left" }]);
  });

  it("names content moving right, which uncovers the page before, left, and the other way right", () => {
    expect(run([[5, 0]]).recognitions.at(-1)).toStrictEqual({
      direction: "left",
    });
    expect(run([[-5, 0]]).recognitions.at(-1)).toStrictEqual({
      direction: "right",
    });
  });

  it("refuses one that went more than 20 points up or down, for the rest of the gesture", () => {
    const { recognitions } = run([
      [0, 15],
      [0, 6],
      [40, 0],
      [40, 0],
    ]);

    expect(recognitions).toStrictEqual([
      "pending",
      "refuse",
      "refuse",
      "refuse",
    ]);
  });

  it("sums up and down, so a scroll that comes back to where it began can still turn into a swipe", () => {
    expect(run([[0, -21]]).recognitions).toStrictEqual(["refuse"]);
    expect(
      run([
        [0, 15],
        [0, -15],
        [5, 0],
      ]).recognitions.at(-1)
    ).toStrictEqual({
      direction: "left",
    });
  });
});

const noBack = () => ({ canGoBack: false, canGoForward: true });

const right = () => ({ canScrollLeft: false, canScrollRight: true });

const PAGE = {
  key: "a",
  id: 7,
  bounds: { x: 100, y: 50, width: 800, height: 600 },
};

/** A swipe back over a page with history both ways that cannot scroll sideways. */
const start = (
  changes: Partial<SwipeStart<string>> = {}
): SwipeStart<string> => ({
  direction: "left",
  takesSwipes: true,
  page: PAGE,
  pointer: { x: 400, y: 300 },
  covered: false,
  overlays: [],
  navigation: () => ({ canGoBack: true, canGoForward: true }),
  edge: () => PAGE_AT_BOTH_EDGES,
  ...changes,
});

describe(decideSwipeStart, () => {
  it("takes the page under the pointer back for a swipe left and forward for one right", () => {
    expect(decideSwipeStart(start())).toStrictEqual({
      action: "back",
      page: PAGE,
    });
    expect(decideSwipeStart(start({ direction: "right" }))).toStrictEqual({
      action: "forward",
      page: PAGE,
    });
  });

  it("refuses a window that is neither the main window nor a tab's own", () => {
    expect(decideSwipeStart(start({ takesSwipes: false }))).toStrictEqual({
      refusal: "noView",
    });
  });

  it("refuses with the pointer over no shown page", () => {
    expect(decideSwipeStart(start({ page: undefined }))).toStrictEqual({
      refusal: "pointerOutsideView",
    });
  });

  it("refuses anywhere while a card or menu covers the page", () => {
    expect(decideSwipeStart(start({ covered: true }))).toStrictEqual({
      refusal: "covered",
    });
    expect(
      decideSwipeStart(start({ covered: true, page: undefined }))
    ).toStrictEqual({ refusal: "covered" });
  });

  it("refuses over a view of Meru's own on the page, and takes the page beside it", () => {
    const toast = { x: 484, y: 554, width: 416, height: 96 };

    expect(
      decideSwipeStart(
        start({ overlays: [toast], pointer: { x: 500, y: 600 } })
      )
    ).toStrictEqual({ refusal: "pointerOverOverlay" });
    expect(
      decideSwipeStart(
        start({ overlays: [toast], pointer: { x: 400, y: 600 } })
      )
    ).toStrictEqual({ action: "back", page: PAGE });
  });

  it("refuses with no history that way, or no page to ask", () => {
    expect(decideSwipeStart(start({ navigation: noBack }))).toStrictEqual({
      refusal: "noHistoryEntry",
    });
    expect(
      decideSwipeStart(start({ navigation: noBack, direction: "right" }))
    ).toStrictEqual({ action: "forward", page: PAGE });
    expect(decideSwipeStart(start({ navigation: () => null }))).toStrictEqual({
      refusal: "noHistoryEntry",
    });
  });

  it("leaves the swipe to a page that can still scroll that way, by its own report", () => {
    const asked: number[] = [];

    expect(
      decideSwipeStart(
        start({
          direction: "right",
          edge: (id) => {
            asked.push(id);

            return right();
          },
        })
      )
    ).toStrictEqual({ refusal: "pageCanStillScroll" });
    expect(decideSwipeStart(start({ edge: right }))).toStrictEqual({
      action: "back",
      page: PAGE,
    });
    expect(asked).toStrictEqual([PAGE.id]);
  });
});

const PAGE_SIZE = { width: 800, height: 600 };

const placed = (progress: number, direction: "left" | "right") => {
  const { centerX, centerY, opacity } = swipeBubbleLayout(
    progress,
    PAGE_SIZE,
    direction
  );

  return [centerX, centerY, Math.round(opacity * 1000) / 1000];
};

describe(swipeBubbleLayout, () => {
  it("starts the circle just outside the edge it goes towards, faint, and has it arrive with the gap to spare, opaque", () => {
    expect([
      placed(0, "left"),
      placed(0.075, "left"),
      placed(0.15, "left"),
      placed(0.3, "left"),
      placed(1, "left"),
      placed(0.3, "right"),
    ]).toStrictEqual([
      [-22, 300, 0],
      [-9, 300, 0.313],
      [4, 300, 0.75],
      [30, 300, 1],
      [30, 300, 1],
      [770, 300, 1],
    ]);
  });

  it("sizes the chevron from the diameter, its line never under two points", () => {
    const small = { ...SWIPE_TUNING, overlayDiameter: 20 };

    expect([
      swipeBubbleLayout(0.5, PAGE_SIZE, "left"),
      swipeBubbleLayout(0.5, PAGE_SIZE, "left", small).lineWidth,
    ]).toStrictEqual([
      {
        centerX: 30,
        centerY: 300,
        diameter: 44,
        opacity: 1,
        chevronHalfHeight: 0.17 * 44,
        chevronHalfWidth: 0.11 * 44,
        lineWidth: 0.07 * 44,
      },
      2,
    ]);
  });
});

describe(parseSwipePreview, () => {
  it("reads a direction and a progress, and nothing else", () => {
    expect(
      [
        "left:0.15",
        "right:1",
        "left:0",
        "up:0.5",
        "left:2",
        "left:",
        "left",
        undefined,
      ].map(parseSwipePreview)
    ).toStrictEqual([
      { direction: "left", progress: 0.15 },
      { direction: "right", progress: 1 },
      { direction: "left", progress: 0 },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});
