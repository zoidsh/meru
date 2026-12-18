import { describe, expect, it } from "vitest";

import { recognizeSwipe, SWIPE_START } from "./swipe-gesture.ts";
import type { SwipeAccumulator, SwipeRecognition } from "./swipe-gesture.ts";

/** What each event of a gesture, from its Began, is recognized as. */
const run = (
  events: readonly [number, number][],
  start: SwipeAccumulator = SWIPE_START
) => {
  let state = start;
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

  it("counts up and down by their sum, so a scroll back and forth stays a scroll", () => {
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

  it("starts again from nothing at a new Began", () => {
    const refused = run([[0, 30]]).state;

    expect(refused.refused).toBeTruthy();
    expect(run([[5, 0]], refused).recognitions).toStrictEqual(["refuse"]);
    expect(run([[5, 0]], SWIPE_START).recognitions).toStrictEqual([
      { direction: "left" },
    ]);
  });
});
