import { describe, expect, it } from "vitest";

import type { SoundRequest } from "#contract/shell-sound.ts";
import { createInitialSettings, readSetting } from "#core/settings.ts";
import type { Settings } from "#core/settings.ts";
import { SOUND_QUIET_PERIOD } from "#core/sounds.ts";
import type { Notifier } from "#platform/notifications.ts";

import { createSoundingNotifier } from "./notification-sounds.ts";
import type { SoundSettle } from "./sounds.ts";

const NOW = new Date(2026, 10, 17, 14);
const noop = () => {};

const setup = (
  changed: Partial<Settings> = {},
  { unsent = false }: { unsent?: boolean } = {}
) => {
  const silent: (boolean | undefined)[] = [];
  const played: SoundRequest[] = [];
  const settles: (SoundSettle | undefined)[] = [];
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
      play: (request, settle) => {
        played.push(request);
        settles.push(settle);

        // As the real output does when the shell is gone.
        if (unsent) {
          settle?.(false);
        }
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
    askedMail: () =>
      sounding.show(
        { title: "Test notification", body: "" },
        { onClick: noop, onGone: noop },
        { role: "newEmail", profileId: "p1", asked: true }
      ),
    silent,
    played: () => played.map(({ sound }) => sound),
    /** The `settle` the sound numbered `index` was played with. */
    settle: (index: number, heard: boolean) => {
      settles[index]?.(heard);
    },
    settles,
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

  it("sounds the next mail within five seconds of a sound that went unheard", () => {
    const { mail, played, pass, settle } = setup();

    mail();
    pass(1000);
    settle(0, false);
    pass(1000);
    mail();

    expect(played()).toStrictEqual(["welcome", "welcome"]);
  });

  it("keeps the next mail within five seconds silent when nothing says the sound went unheard", () => {
    const { mail, played, pass } = setup();

    mail();
    pass(2000);
    mail();

    expect(played()).toStrictEqual(["welcome"]);
  });

  it("puts back the quiet period, from the first send, of a sound that started late", () => {
    const { mail, played, pass, settle } = setup();

    mail();
    pass(2000);
    settle(0, false);
    pass(500);
    settle(0, true);
    pass(500);
    mail();
    pass(2100);
    mail();

    expect(played()).toStrictEqual(["welcome", "welcome"]);
  });

  it("never gives back a later sound's quiet period for an earlier one unheard", () => {
    const { mail, played, pass, settle } = setup();

    mail();
    pass(SOUND_QUIET_PERIOD);
    mail();
    pass(500);
    settle(0, false);
    pass(500);
    mail();

    expect(played()).toStrictEqual(["welcome", "welcome"]);
  });

  it("never moves a later sound's quiet period back for an earlier one that started late", () => {
    const { mail, played, pass, settle } = setup();

    mail();
    pass(1000);
    settle(0, false);
    pass(1000);
    mail();
    pass(500);
    settle(0, true);
    pass(4000);
    mail();

    expect(played()).toStrictEqual(["welcome", "welcome"]);
  });

  it("lets each notification of a burst sound again while its sound cannot be sent", () => {
    const { mail, download, played } = setup({}, { unsent: true });

    mail();
    mail();
    download();

    expect(played()).toStrictEqual(["welcome", "welcome", "nod"]);
  });

  it("gives an asked sound, which starts no quiet period, nothing to settle", () => {
    const { askedMail, played, settles } = setup();

    askedMail();

    expect([played(), settles]).toStrictEqual([["welcome"], [undefined]]);
  });
});
