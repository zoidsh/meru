import { describe, expect, it } from "vitest";

import { recordInto } from "#core/log.fake.ts";
import { createFakePower } from "#platform/power.fake.ts";

import { createSleep } from "./sleep.ts";

const setup = () => {
  const system = createFakePower();
  const logs: string[] = [];
  const sleep = createSleep({ power: system.power, log: recordInto(logs) });

  return { ...system, sleep, logs };
};

describe(createSleep, () => {
  it("is asleep from suspend until resume", () => {
    const { sleep, suspend, resume } = setup();
    const seen = [sleep.asleep()];

    suspend();
    seen.push(sleep.asleep());
    resume();
    seen.push(sleep.asleep());

    expect(seen).toStrictEqual([false, true, false]);
  });

  it("tells each wake listener in order once it is awake, before a resume listener added after it", () => {
    const { sleep, power, suspend, resume } = setup();
    const told: string[] = [];

    sleep.onWake(() => {
      told.push(`first ${sleep.asleep()}`);
    });
    sleep.onWake(() => {
      told.push("second");
    });
    power.onResume(() => {
      told.push("resync");
    });
    suspend();
    resume();

    expect(told).toStrictEqual(["first false", "second", "resync"]);
  });

  it("takes a resume with no suspend before it as a wake, leaving it awake", () => {
    const { sleep, resume, logs } = setup();
    let wakes = 0;

    sleep.onWake(() => {
      wakes += 1;
    });
    resume();

    expect([sleep.asleep(), wakes, logs]).toStrictEqual([
      false,
      1,
      ["system-resumed"],
    ]);
  });
});
