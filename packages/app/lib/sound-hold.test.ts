import { describe, expect, test } from "bun:test";
import { createSoundHold, SOUND_HOLD_TICK } from "./sound-hold";

function setup() {
  const clock = { time: 1_000_000, idle: 0 };
  const hold = createSoundHold({ now: () => clock.time, idleSeconds: () => clock.idle });

  // Advances the clock by ticks as the app's interval would, with input at the
  // last moment unless `idle` says otherwise.
  const pass = (duration: number, { idle = 0 } = {}) => {
    const end = clock.time + duration;

    while (clock.time < end) {
      clock.time = Math.min(clock.time + SOUND_HOLD_TICK, end);
      clock.idle += SOUND_HOLD_TICK / 1000;
      hold.tick();
    }

    clock.idle = idle;
  };

  return { clock, hold, pass };
}

describe("createSoundHold", () => {
  test("holds nothing before any sleep", () => {
    const { hold, pass } = setup();

    expect(hold.isHeld()).toBe(false);
    pass(60_000);
    expect(hold.isHeld()).toBe(false);
  });

  for (const trigger of ["suspend", "resume"]) {
    test(`holds from ${trigger} until 30 s have passed and there was input`, () => {
      const { hold, pass } = setup();

      hold.start();
      expect(hold.isHeld()).toBe(true);
      pass(29_000);
      expect(hold.isHeld()).toBe(true);
      pass(1000);
      expect(hold.isHeld()).toBe(false);
    });
  }

  test("stays held after 30 s while nobody has touched the computer", () => {
    const { clock, hold, pass } = setup();

    hold.start();
    pass(5 * 60_000, { idle: 6 * 60 });
    expect(hold.isHeld()).toBe(true);
    // Input 2 s inside the hold is not yet believed, as idle time is rounded.
    clock.idle = Math.floor((5 * 60_000) / 1000) - 1;
    expect(hold.isHeld()).toBe(true);
    clock.idle = Math.floor((5 * 60_000) / 1000) - 2;
    expect(hold.isHeld()).toBe(false);
  });

  test("counts 30 s from the latest trigger", () => {
    const { hold, pass } = setup();

    hold.start();
    pass(20_000);
    hold.start();
    pass(20_000);
    expect(hold.isHeld()).toBe(true);
    pass(10_000);
    expect(hold.isHeld()).toBe(false);
  });

  test("holds when the clock jumps over a minute between ticks", () => {
    const { clock, hold, pass } = setup();

    clock.time += SOUND_HOLD_TICK + 60_001;
    clock.idle = 0;
    expect(hold.isHeld()).toBe(true);
    pass(30_000);
    expect(hold.isHeld()).toBe(false);
  });

  test("holds nothing for a late tick within a minute", () => {
    const { clock, hold } = setup();

    clock.time += SOUND_HOLD_TICK + 60_000;
    expect(hold.isHeld()).toBe(false);
  });

  test("holds when the clock is set back over a minute", () => {
    const { clock, hold } = setup();

    clock.time -= 60_001;
    expect(hold.isHeld()).toBe(true);
  });

  test("ends one hold and starts the next at the next sleep", () => {
    const { hold, pass } = setup();

    hold.start();
    pass(30_000);
    expect(hold.isHeld()).toBe(false);
    hold.start();
    expect(hold.isHeld()).toBe(true);
  });
});
