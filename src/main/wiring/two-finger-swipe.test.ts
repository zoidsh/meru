import path from "node:path";

import { describe, expect, it } from "vitest";

import { recordedLog } from "#core/log.fake.ts";
import { SWIPE_TUNING } from "#core/swipe-gesture.ts";
import { createFakeSwipeGestures } from "#platform/swipe-gesture.fake.ts";
import { createSwipeGestures } from "#platform/swipe-gesture.ts";

import { wireTwoFingerSwipe } from "./two-finger-swipe.ts";

const wire = () => {
  const fake = createFakeSwipeGestures();
  const { log, lines } = recordedLog();

  wireTwoFingerSwipe({ log, load: () => fake.gestures });

  return { fake, lines };
};

describe(wireTwoFingerSwipe, () => {
  it("starts the addon with the tuning it needs and says it is ready", () => {
    const { fake, lines } = wire();

    expect(fake.started()).toBeTruthy();
    expect(fake.tuning()).toStrictEqual(SWIPE_TUNING);
    expect(lines).toStrictEqual(["swipe-gestures-ready trackingEnabled=true"]);
  });

  it("starts nothing where the platform has no two-finger swipe", () => {
    for (const platform of ["win32", "linux"] as const) {
      const { log, lines } = recordedLog();

      wireTwoFingerSwipe({ log, load: () => createSwipeGestures(platform) });

      expect(lines).toStrictEqual([]);
    }
  });

  it("goes on without the gesture when the addon does not load", () => {
    const { log, lines } = recordedLog();

    wireTwoFingerSwipe({
      log,
      load: () =>
        createSwipeGestures("darwin", path.join(import.meta.dirname, "none")),
    });

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^swipe-gestures-unavailable error=/u);
  });

  it("refuses a recognized swipe and logs the direction it would have asked about", () => {
    const { fake, lines } = wire();

    expect(fake.candidate({ deltaX: 2, deltaY: 0 })).toBe("pending");
    expect(fake.candidate({ deltaX: 2, deltaY: 0 })).toBe("refuse");
    expect(fake.candidate({ gesture: 2, deltaX: -5, deltaY: 0 })).toBe(
      "refuse"
    );
    expect(lines.slice(1)).toStrictEqual([
      "swipe-gesture-recognized direction=left reason=inert",
      "swipe-gesture-recognized direction=right reason=inert",
    ]);
  });

  it("forgets the last gesture's deltas at a new one, and logs nothing of a scroll", () => {
    const { fake, lines } = wire();

    expect(fake.candidate({ deltaX: 2, deltaY: 30 })).toBe("refuse");
    expect(fake.candidate({ deltaX: 9, deltaY: 0 })).toBe("refuse");
    expect(fake.candidate({ gesture: 2, deltaX: 2, deltaY: 0 })).toBe(
      "pending"
    );
    expect(lines.slice(1)).toStrictEqual([]);
  });

  it("notes a swipe that began while the last was settling", () => {
    const { fake, lines } = wire();

    fake.candidate({ deltaX: 5, deltaY: 0, afterSettling: true });

    expect(lines.at(-1)).toBe(
      "swipe-gesture-recognized direction=left reason=inert afterSettling=true"
    );
  });
});
