import { describe, expect, it } from "vitest";

import type { Capability } from "#core/entitlement.ts";
import { silentLog } from "#core/log.fake.ts";
import type { Settings } from "#core/settings.ts";
import { newProfile } from "#core/state.ts";

import { createSettingsStore } from "../settings.ts";
import { wantedSounds } from "./sound-files.ts";

const profiles = {
  get: () => ({
    profiles: [newProfile("work", "Work"), newProfile("home", "Home")],
  }),
};

const store = (
  initial: Partial<Settings>,
  can: (capability: Capability) => boolean = () => true
) =>
  createSettingsStore({
    initial: { version: 1, ...initial },
    save: () => Promise.resolve(),
    platform: "win32",
    log: silentLog,
    can,
  });

describe(wantedSounds, () => {
  it("names the app's and each profile's new mail sound and the other notifications', at the volume", async () => {
    const settings = store({
      notificationSound: "sunrise",
      otherNotificationSound: "sip",
      notificationSoundVolume: 0.4,
    });

    await settings.setOverride("home", "notificationSound", "tide");

    expect(wantedSounds(settings, profiles)).toStrictEqual([
      { sound: "sunrise", volume: 0.4 },
      { sound: "sunrise", volume: 0.4 },
      { sound: "tide", volume: 0.4 },
      { sound: "sip", volume: 0.4 },
    ]);
  });

  it("names no file for the system's sound or none", () => {
    const settings = store({
      notificationSound: "system",
      otherNotificationSound: "none",
    });

    expect(wantedSounds(settings, profiles)).toStrictEqual([]);
  });

  it("names the free sounds while Meru Pro's are refused, since those are what play", () => {
    const settings = store(
      { notificationSound: "sunrise", otherNotificationSound: "sip" },
      () => false
    );

    expect(wantedSounds(settings, profiles)).toStrictEqual([
      { sound: "welcome", volume: 1 },
      { sound: "welcome", volume: 1 },
      { sound: "welcome", volume: 1 },
      { sound: "nod", volume: 1 },
    ]);
  });
});
