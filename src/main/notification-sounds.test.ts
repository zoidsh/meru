import { describe, expect, it } from "vitest";

import type { SoundRequest } from "#contract/shell-sound.ts";
import { createInitialSettings, readSetting } from "#core/settings.ts";
import type { Settings } from "#core/settings.ts";
import { SOUND_QUIET_PERIOD } from "#core/sounds.ts";
import type { Notifier } from "#platform/notifications.ts";

import { createSoundingNotifier } from "./notification-sounds.ts";

const NOW = new Date(2026, 10, 17, 14);
const noop = () => {};

const setup = (changed: Partial<Settings> = {}) => {
  const silent: (boolean | undefined)[] = [];
  const played: SoundRequest[] = [];
  const settings: Settings = { ...createInitialSettings(), ...changed };
  let clock = NOW;
  const notifier: Notifier = {
    show: (content) => {
      silent.push(content.silent);

      return { close: noop };
    },
  };
  const sounding = createSoundingNotifier({
    notifier,
    setting: (key, profileId) =>
      readSetting(settings, key, "darwin", profileId),
    now: () => clock,
    output: {
      quiet: false,
      play: (request) => {
        played.push(request);
      },
    },
  });

  return {
    mail: () =>
      sounding.show(
        { title: "Ada", body: "Lunch?" },
        { onClick: noop, onGone: noop },
        { role: "newEmail", profileId: "p1" }
      ),
    download: () =>
      sounding.show(
        { title: "Downloaded report.pdf", body: "" },
        { onClick: noop, onGone: noop },
        { role: "other" }
      ),
    quietPage: () =>
      sounding.show(
        { title: "Calendar", body: "Standup" },
        { onClick: noop, onGone: noop },
        { role: "other", silent: true }
      ),
    silent,
    played: () => played.map(({ sound }) => sound),
    pass: (milliseconds: number) => {
      clock = new Date(clock.getTime() + milliseconds);
    },
  };
};

describe(createSoundingNotifier, () => {
  it("keeps a download's notification quiet within five seconds of new mail's sound, and sounds it after", () => {
    const { mail, download, played, pass } = setup();

    mail();
    pass(SOUND_QUIET_PERIOD - 1);
    download();
    pass(1);
    download();

    expect(played()).toStrictEqual(["welcome", "nod"]);
  });

  it("shows the second notification without the system's sound in the quiet period when the system's is chosen", () => {
    const { mail, download, silent, pass } = setup({
      notificationSound: "system",
      otherNotificationSound: "system",
    });

    mail();
    pass(SOUND_QUIET_PERIOD - 1);
    download();
    pass(1);
    download();

    expect(silent).toStrictEqual([false, true, false]);
  });

  it("shows one asked to be silent with no sound of either kind, leaving the next to sound", () => {
    const { quietPage, download, silent, played } = setup({
      otherNotificationSound: "system",
    });

    quietPage();
    download();

    expect(silent).toStrictEqual([true, false]);
    expect(played()).toStrictEqual([]);
  });
});
