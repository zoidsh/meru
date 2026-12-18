import { describe, expect, it } from "vitest";

import { SWIPE_TUNING } from "#core/swipe-gesture.ts";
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

  const addon: SwipeAddon = {
    start: (...args) => {
      started = args;
    },
    stop: () => {
      started = undefined;
    },
    isTrackingEnabled: () => true,
    hasWindow: () => false,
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
    candidate: (...args: AddonCandidate) => {
      const [onCandidate, , buffer] = begun();

      onCandidate(...args);

      return [...new Float64Array(buffer)];
    },
    end: (...args: AddonEnd) => {
      begun()[1](...args);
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

  return { fake, rethrown, candidates };
};

describe(swipeGesturesOver, () => {
  it("hands the addon the tracking tuning and a buffer for seven answers", () => {
    const { fake } = setup();
    const [buffer, completionAmount, stale] = fake.begun().slice(2) as [
      ArrayBuffer,
      number,
      number,
    ];

    expect(buffer.byteLength).toBe(7 * 8);
    expect(completionAmount).toBe(SWIPE_TUNING.completionAmount);
    expect(stale).toBe(SWIPE_TUNING.staleTrackingTimeout);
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
