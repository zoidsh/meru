import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { recordInto } from "#core/log.fake.ts";
import type { Power } from "#platform/power.ts";

import {
  WAKE_GAP,
  WAKE_HOLD,
  WAKE_TICK,
  createSoundHold,
} from "./sound-hold.ts";

const START = new Date(2026, 11, 8, 9).getTime();

/** A `Power` whose events the test fires and whose idle time it sets. */
const fakePower = () => {
  const suspend: (() => void)[] = [];
  const resume: (() => void)[] = [];
  let idle = Number.POSITIVE_INFINITY;
  const power: Power = {
    onSuspend: (listener) => {
      suspend.push(listener);
    },
    onResume: (listener) => {
      resume.push(listener);
    },
    idleSeconds: () => idle,
  };

  return {
    power,
    suspend: () => {
      for (const listener of suspend) {
        listener();
      }
    },
    resume: () => {
      for (const listener of resume) {
        listener();
      }
    },
    idle: (seconds: number) => {
      idle = seconds;
    },
  };
};

const setup = () => {
  const fake = fakePower();
  const logs: string[] = [];
  const hold = createSoundHold({
    power: fake.power,
    now: Date.now,
    log: recordInto(logs),
  });

  return { ...fake, hold, logs };
};

/** The clock jumps, as across a sleep, with no timer run meanwhile. */
const jump = (milliseconds: number) => {
  vi.setSystemTime(Date.now() + milliseconds);
};

describe(createSoundHold, () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: START });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("holds nothing until something starts it", () => {
    const { hold } = setup();

    vi.advanceTimersByTime(WAKE_TICK * 20);

    expect([hold.heldSince(), hold.endedAt()]).toStrictEqual([
      undefined,
      undefined,
    ]);
  });

  it("starts at the system's suspend and at its resume, logging each", () => {
    const suspended = setup();
    const resumed = setup();

    suspended.suspend();
    resumed.resume();

    expect([
      suspended.hold.heldSince(),
      suspended.logs,
      resumed.hold.heldSince(),
      resumed.logs,
    ]).toStrictEqual([
      START,
      ["sound-hold source=suspend"],
      START,
      ["sound-hold source=resume"],
    ]);
  });

  it("takes a gap of 70 s after the last tick for running and one of 71 s for a sleep", () => {
    const awake = setup();

    jump(WAKE_TICK + WAKE_GAP);

    expect(awake.hold.heldSince()).toBeUndefined();

    const asleep = setup();

    jump(WAKE_TICK + WAKE_GAP + 1);

    expect([asleep.hold.heldSince(), asleep.logs]).toStrictEqual([
      Date.now(),
      ["sound-hold source=gap"],
    ]);
  });

  it("finds a gap at a tick as well as at a sound decision", () => {
    const { hold, logs } = setup();

    vi.advanceTimersByTime(WAKE_TICK);
    jump(WAKE_TICK + WAKE_GAP + 1);
    vi.advanceTimersByTime(WAKE_TICK);

    expect(logs).toStrictEqual(["sound-hold source=gap"]);
    expect(hold.heldSince()).toBeDefined();
  });

  it("starts nothing when the clock goes back, and measures the next gap from there", () => {
    const { hold, logs } = setup();

    jump(-WAKE_GAP * 10);
    vi.advanceTimersByTime(WAKE_TICK);
    jump(WAKE_TICK + WAKE_GAP);

    expect([hold.heldSince(), logs]).toStrictEqual([undefined, []]);
  });

  it("stays on with input but before WAKE_HOLD has passed", () => {
    const { hold, suspend, idle } = setup();

    suspend();
    vi.advanceTimersByTime(WAKE_HOLD - 1);
    idle(0);

    expect(hold.heldSince()).toBe(START);
  });

  it("stays on after WAKE_HOLD while nothing was touched since the trigger", () => {
    const { hold, resume, idle } = setup();

    resume();
    vi.advanceTimersByTime(WAKE_HOLD * 4);
    idle((WAKE_HOLD * 4) / 1000);

    expect(hold.heldSince()).toBe(START);
  });

  it("ends once both have passed, at the decision that finds them, and keeps when", () => {
    const { hold, resume, idle } = setup();

    resume();
    vi.advanceTimersByTime(WAKE_HOLD);
    idle(0);

    const at = Date.now();

    expect([hold.heldSince(), hold.endedAt()]).toStrictEqual([undefined, at]);
  });

  it("ends at a tick too", () => {
    const { hold, resume, idle } = setup();

    resume();
    idle(0);
    vi.advanceTimersByTime(WAKE_HOLD + WAKE_TICK);

    // The first tick at or past WAKE_HOLD.
    expect(hold.endedAt()).toBe(START + WAKE_TICK * 3);
  });

  it("reads input only two whole seconds inside the time since the trigger", () => {
    const { hold, resume, idle } = setup();
    const elapsed = WAKE_HOLD + 5000;

    resume();
    jump(elapsed);
    idle(elapsed / 1000);

    expect(hold.heldSince()).toBe(START);

    idle(elapsed / 1000 - 1);

    expect(hold.heldSince()).toBe(START);

    idle(elapsed / 1000 - 2);

    expect(hold.heldSince()).toBeUndefined();
  });

  it("restarts from a later trigger, keeping when the hold began", () => {
    const { hold, suspend, resume, idle } = setup();

    suspend();
    jump(WAKE_HOLD);
    resume();
    jump(WAKE_HOLD - 1);
    idle(0);

    expect(hold.heldSince()).toBe(START);

    jump(1);

    expect(hold.heldSince()).toBeUndefined();
  });

  it("stops ticking once disposed", () => {
    const { hold } = setup();

    hold.dispose();

    expect(vi.getTimerCount()).toBe(0);
  });
});
