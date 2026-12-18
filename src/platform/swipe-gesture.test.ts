import { describe, expect, it } from "vitest";

import { SWIPE_TUNING, swipeBubbleLayout } from "#core/swipe-gesture.ts";
import type { SwipeGestureDirection } from "#core/swipe-gesture.ts";

import { swipeGesturesOver } from "./swipe-gesture.ts";
import type {
  SwipeAddon,
  SwipeAnswer,
  SwipeCandidate,
} from "./swipe-gesture.ts";

type AddonCandidate = Parameters<Parameters<SwipeAddon["start"]>[0]>;
type AddonEnd = Parameters<Parameters<SwipeAddon["start"]>[1]>;

/** The addon's calls as the native side makes them, and the answer it reads. */
const fakeAddon = () => {
  let started: Parameters<SwipeAddon["start"]> | undefined;
  const previews: unknown[][] = [];

  const addon: SwipeAddon = {
    start: (...args) => {
      started = args;
    },
    stop: () => {
      started = undefined;
    },
    isTrackingEnabled: () => true,
    hasWindow: () => false,
    previewBubble: (...args) => {
      previews.push([
        ...args.slice(0, -1),
        [...new Float64Array(args.at(-1) as ArrayBuffer)],
      ]);

      return true;
    },
    hideBubble: () => {},
  };

  const begun = () => {
    if (!started) {
      throw new Error("The addon was not started");
    }

    return started;
  };

  return {
    addon,
    begun,
    previews,
    candidate: (...args: AddonCandidate) => {
      const { 0: onCandidate, 3: buffer } = begun();

      onCandidate(...args);

      return [...new Float64Array(buffer)];
    },
    end: (...args: AddonEnd) => {
      begun()[1](...args);
    },
    /** A step of the tracked swipe, after the addon marks the layout unwritten. */
    progress: (progress: number) => {
      const { 2: onProgress, 4: buffer } = begun();
      const layout = new Float64Array(buffer);

      layout[0] = 0;
      onProgress(progress);

      return [...layout];
    },
  };
};

const setup = ({
  answer = (): SwipeAnswer => "pending",
  onEnd = () => {
    // Nothing to do.
  },
}: {
  answer?: (candidate: SwipeCandidate) => SwipeAnswer;
  onEnd?: (
    id: number,
    direction: SwipeGestureDirection,
    committed: boolean,
    maxProgress: number
  ) => void;
} = {}) => {
  const fake = fakeAddon();
  const rethrown: unknown[] = [];
  const candidates: SwipeCandidate[] = [];
  const gestures = swipeGesturesOver(fake.addon, (thrown) => {
    rethrown.push(thrown);
  });

  gestures.start({
    tuning: SWIPE_TUNING,
    onCandidate: (candidate) => {
      candidates.push(candidate);

      return answer(candidate);
    },
    onEnd,
  });

  return { fake, gestures, rethrown, candidates };
};

const PAGE = { x: 100, y: 40, width: 800, height: 600 };

/** What the addon draws the bubble from, as `swipeBubbleLayout` lays it out. */
const drawn = (progress: number, direction: SwipeGestureDirection) => {
  const layout = swipeBubbleLayout(progress, PAGE, direction);

  return [
    1,
    layout.centerX,
    layout.centerY,
    layout.diameter,
    layout.opacity,
    layout.chevronHalfHeight,
    layout.chevronHalfWidth,
    layout.lineWidth,
    SWIPE_TUNING.overlayFill,
    SWIPE_TUNING.overlayChevron,
    SWIPE_TUNING.overlayShadowOpacity,
    SWIPE_TUNING.overlayShadowBlur,
    SWIPE_TUNING.overlayFadeOutDuration,
  ];
};

describe(swipeGesturesOver, () => {
  it("hands the addon the tracking tuning, a buffer for seven answers and one for thirteen numbers of the bubble", () => {
    const { fake } = setup();
    const [answer, layout, completionAmount, stale] = fake.begun().slice(3) as [
      ArrayBuffer,
      ArrayBuffer,
      number,
      number,
    ];

    expect([
      answer.byteLength,
      layout.byteLength,
      completionAmount,
      stale,
    ]).toStrictEqual([
      7 * 8,
      13 * 8,
      SWIPE_TUNING.completionAmount,
      SWIPE_TUNING.staleTrackingTimeout,
    ]);
  });

  it("lays the bubble out over the page the last answer tracked, and writes nothing once none is", () => {
    const answers: SwipeAnswer[] = [
      "pending",
      { id: 12, bounds: PAGE, direction: "right" },
      "refuse",
    ];
    const { fake } = setup({ answer: () => answers.shift() ?? "pending" });

    fake.candidate(1, 1, 0, 0n, 0, 0, false);
    const [beforeAnyTarget] = fake.progress(0.5);

    fake.candidate(1, -5, 0, 0n, 0, 0, false);
    const steps = [fake.progress(0.1), fake.progress(0.6)];

    fake.candidate(2, -5, 0, 0n, 0, 0, false);
    const [afterRefusal] = fake.progress(0.5);

    expect({ beforeAnyTarget, steps, afterRefusal }).toStrictEqual({
      beforeAnyTarget: 0,
      steps: [drawn(0.1, "right"), drawn(0.6, "right")],
      afterRefusal: 0,
    });
  });

  it("previews the bubble over a page in a window by its handle, laid out as a swipe would be", () => {
    const { fake, gestures } = setup();
    const handle = Buffer.alloc(8, 1);

    expect([
      gestures.previewBubble(handle, PAGE, "left", 0.15),
      fake.previews,
    ]).toStrictEqual([
      true,
      [[handle, 100, 40, 800, 600, 0, drawn(0.15, "left")]],
    ]);
  });

  it("gives the handler the window as the eight bytes Electron's handle holds", () => {
    const { fake, candidates } = setup();

    fake.candidate(3, 4.5, -1, 0x01_02_03_04_05_06_07_08n, 10, 20, true);

    expect(candidates).toStrictEqual([
      {
        gesture: 3,
        deltaX: 4.5,
        deltaY: -1,
        window: Buffer.from([8, 7, 6, 5, 4, 3, 2, 1]),
        x: 10,
        y: 20,
        afterSettling: true,
      },
    ]);
  });

  it("writes pending and refuse as their kind alone", () => {
    const answers: SwipeAnswer[] = ["pending", "refuse"];
    const { fake } = setup({ answer: () => answers.shift() ?? "pending" });

    expect(fake.candidate(1, 1, 0, 0n, 0, 0, false)).toStrictEqual([
      0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(fake.candidate(1, 1, 0, 0n, 0, 0, false)).toStrictEqual([
      1, 0, 0, 0, 0, 0, 0,
    ]);
  });

  it("writes a target as its kind, page, direction's index and bounds, clearing the last", () => {
    const answers: SwipeAnswer[] = [
      {
        id: 12,
        bounds: { x: 1, y: 2, width: 300, height: 400 },
        direction: "right",
      },
      "refuse",
    ];
    const { fake } = setup({ answer: () => answers.shift() ?? "pending" });

    expect(fake.candidate(1, -5, 0, 0n, 0, 0, false)).toStrictEqual([
      2, 12, 1, 1, 2, 300, 400,
    ]);
    expect(fake.candidate(1, -5, 0, 0n, 0, 0, false)).toStrictEqual([
      1, 0, 0, 0, 0, 0, 0,
    ]);
  });

  it("refuses when the handler throws, and hands its error on", () => {
    const error = new Error("boom");
    const { fake, rethrown } = setup({
      answer: () => {
        throw error;
      },
    });

    expect(fake.candidate(1, 5, 0, 0n, 0, 0, false)[0]).toBe(1);
    expect(rethrown).toStrictEqual([error]);
  });

  it("names the end's direction by its index, and hands on what its handler throws", () => {
    const ends: unknown[] = [];
    const error = new Error("end");
    const { fake, rethrown } = setup({
      onEnd: (...args) => {
        ends.push(args);

        if (args[2]) {
          throw error;
        }
      },
    });

    fake.end(12, 0, false, 0.4);
    fake.end(12, 1, true, 1);

    expect(ends).toStrictEqual([
      [12, "left", false, 0.4],
      [12, "right", true, 1],
    ]);
    expect(rethrown).toStrictEqual([error]);
  });
});
