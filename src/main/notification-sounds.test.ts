import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SoundRequest } from "#contract/shell-sound.ts";
import { recordInto } from "#core/log.fake.ts";
import { createInitialSettings, readSetting } from "#core/settings.ts";
import type { Settings } from "#core/settings.ts";
import { SOUND_QUIET_PERIOD } from "#core/sounds.ts";
import type { NotificationEvents, Notifier } from "#platform/notifications.ts";
import type { Power } from "#platform/power.ts";

import { OLD_MAIL, createSoundingNotifier } from "./notification-sounds.ts";
import { WAKE_HOLD, createSoundHold } from "./sound-hold.ts";
import type { SoundSettle } from "./sounds.ts";

type FailReason = Parameters<
  NonNullable<NotificationEvents["onSoundFailed"]>
>[0];

const NOW = new Date(2026, 10, 17, 14);
const noop = () => {};

const setup = (
  changed: Partial<Settings> = {},
  {
    unsent = false,
    files,
  }: {
    unsent?: boolean;
    /** The files ready, by sound and volume as `nod 0.4`. */
    files?: Map<string, string>;
  } = {}
) => {
  const silent: (boolean | undefined)[] = [];
  const shownSounds: (string | undefined)[] = [];
  const soundFailures: ((reason: FailReason) => void)[] = [];
  const played: SoundRequest[] = [];
  const settles: (SoundSettle | undefined)[] = [];
  const playedAsked: (boolean | undefined)[] = [];
  const settings: Settings = { ...createInitialSettings(), ...changed };
  let clock = NOW;
  const logs: string[] = [];
  const log = recordInto(logs);
  let suspend = noop;
  let idle = Number.POSITIVE_INFINITY;
  const power: Power = {
    onSuspend: (listener) => {
      suspend = listener;
    },
    onResume: noop,
    idleSeconds: () => idle,
  };
  const hold = createSoundHold({ power, now: () => clock.getTime(), log });
  const notifier: Notifier = {
    show: (content, { onSoundFailed }) => {
      silent.push(content.silent);
      shownSounds.push(content.sound);

      if (onSoundFailed) {
        soundFailures.push(onSoundFailed);
      }

      return { close: noop };
    },
  };
  const sounding = createSoundingNotifier({
    notifier,
    files: files && {
      ready: (sound, volume) => files.get(`${sound} ${volume}`),
    },
    setting: (key, profileId) =>
      readSetting(settings, key, "darwin", profileId),
    now: () => clock,
    output: {
      quiet: false,
      play: (request, settle, asked) => {
        played.push(request);
        settles.push(settle);
        playedAsked.push(asked);

        // As the real output does when the shell is gone.
        if (unsent) {
          settle?.(false);
        }
      },
    },
    hold,
    log,
  });

  return {
    mail: (issued?: number) =>
      sounding.show(
        { title: "Ada", body: "Lunch?" },
        { onClick: noop, onGone: noop },
        { role: "newEmail", profileId: "p1", issued }
      ),
    code: (issued: number) =>
      sounding.show(
        { title: "Example", body: "Your code is 493021" },
        { onClick: noop, onGone: noop },
        { role: "other", profileId: "p1", issued }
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
    /** The file each shown notification carries for the system to play. */
    shownSounds,
    /**
     * The system fails the notification numbered `index` of those with a
     * file, for `reason`.
     */
    failSound: (index: number, reason: FailReason) => {
      soundFailures[index]?.(reason);
    },
    played: () => played.map(({ sound }) => sound),
    requests: played,
    /** The `settle` the sound numbered `index` was played with. */
    settle: (index: number, heard: boolean) => {
      settles[index]?.(heard);
    },
    settles,
    playedAsked,
    pass: (milliseconds: number) => {
      clock = new Date(clock.getTime() + milliseconds);
    },
    now: () => clock.getTime(),
    logs,
    /** The computer goes to sleep, and the hold begins. */
    sleep: () => {
      idle = Number.POSITIVE_INFINITY;
      suspend();
    },
    /** Someone is at the computer, so a hold may end. */
    touch: () => {
      idle = 0;
    },
  };
};

describe(createSoundingNotifier, () => {
  // The hold's ticker.
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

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

  it("plays an asked sound as asked for, so the desktop's Do Not Disturb never holds it, and new mail's as not", () => {
    const { mail, askedMail, playedAsked, pass } = setup();

    askedMail();
    mail();
    pass(SOUND_QUIET_PERIOD);
    mail();

    expect(playedAsked).toStrictEqual([true, undefined, undefined]);
  });

  it("shows every notification silent and sends no sound while the hold is on, a download's too", () => {
    const { mail, download, silent, played, sleep, now } = setup();

    sleep();
    mail(now());
    download();

    expect([silent, played()]).toStrictEqual([[true, true], []]);
  });

  it("keeps the system's sound off too while the hold is on", () => {
    const { mail, silent, sleep, now } = setup({
      notificationSound: "system",
    });

    sleep();
    mail(now());

    expect(silent).toStrictEqual([true]);
  });

  it("sounds once the hold has ended, and holds nothing the person asked for", () => {
    const { mail, askedMail, played, sleep, touch, pass, now } = setup();

    sleep();
    askedMail();
    pass(WAKE_HOLD);
    touch();
    mail(now());

    expect(played()).toStrictEqual(["welcome", "welcome"]);
  });

  it("silences mail that came before the hold ended, found after it, and sounds mail that came since", () => {
    const { mail, played, sleep, touch, pass, now } = setup();
    const asleep = now();

    sleep();
    pass(WAKE_HOLD);
    touch();
    mail(asleep);
    pass(1);
    mail(now());

    expect(played()).toStrictEqual(["welcome"]);
  });

  it("silences a code that came before the hold ended", () => {
    const { code, played, sleep, touch, pass, now } = setup();
    const asleep = now();

    sleep();
    pass(WAKE_HOLD);
    touch();
    code(asleep);
    code(now());

    expect(played()).toStrictEqual(["nod"]);
  });

  it("silences mail and a code that came over five minutes before they were found, with no hold", () => {
    const { mail, code, played, pass, now } = setup();

    mail(now() - OLD_MAIL - 1);
    code(now() - OLD_MAIL - 1);
    mail(now() - OLD_MAIL);
    pass(SOUND_QUIET_PERIOD);
    code(now() - OLD_MAIL);

    expect(played()).toStrictEqual(["welcome", "nod"]);
  });

  it("leaves the quiet period as it was for a sound it held", () => {
    const { mail, played, pass, now } = setup();

    mail(now() - OLD_MAIL - 1);
    pass(1);
    mail(now());

    expect(played()).toStrictEqual(["welcome"]);
  });

  it("logs a hold's held sounds once, and each new hold's again", () => {
    const { mail, download, logs, sleep, touch, pass, now } = setup();

    sleep();
    mail(now());
    download();
    pass(WAKE_HOLD);
    touch();
    pass(SOUND_QUIET_PERIOD);
    mail(now());
    sleep();
    download();

    expect(logs).toStrictEqual([
      "sound-hold source=suspend",
      "sound-held reason=hold",
      "sound-hold source=suspend",
      "sound-held reason=hold",
    ]);
  });

  it("logs old mail's held sounds once until a sound plays", () => {
    const { mail, logs, pass, now } = setup();

    mail(now() - OLD_MAIL - 1);
    mail(now() - OLD_MAIL - 1);
    mail(now());
    pass(SOUND_QUIET_PERIOD);
    mail(now() - OLD_MAIL - 1);

    expect(logs).toStrictEqual([
      "sound-held reason=old-mail",
      "sound-held reason=old-mail",
    ]);
  });

  it("logs nothing held for a notification with no sound to hold", () => {
    const { mail, quietPage, logs, sleep, now } = setup({
      notificationSound: "none",
    });

    sleep();
    mail(now());
    mail(now() - OLD_MAIL - 1);
    quietPage();

    expect(logs).toStrictEqual(["sound-hold source=suspend"]);
  });
});

describe("a sound the system plays from its file", () => {
  const WELCOME =
    "C:\\Users\\ada\\AppData\\Roaming\\Meru\\notification-sounds\\welcome-100-1a2b3c4d.wav";
  const ready = () => new Map([["welcome 1", WELCOME]]);

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("goes with the notification, shown with the system's sound, and nothing goes to the shell", () => {
    const { mail, shownSounds, silent, played } = setup({}, { files: ready() });

    mail();

    expect([shownSounds, silent, played()]).toStrictEqual([
      [WELCOME],
      [false],
      [],
    ]);
  });

  it("plays in the shell as before while its file is not ready", () => {
    const { mail, download, shownSounds, silent, played, pass } = setup(
      {},
      { files: new Map() }
    );

    mail();
    pass(SOUND_QUIET_PERIOD);
    download();

    expect([shownSounds, silent, played()]).toStrictEqual([
      [undefined, undefined],
      [true, true],
      ["welcome", "nod"],
    ]);
  });

  it("is the file at the volume setting", () => {
    const files = new Map([["welcome 0.4", WELCOME]]);
    const { mail, shownSounds } = setup(
      { notificationSoundVolume: 0.4 },
      { files }
    );

    mail();

    expect(shownSounds).toStrictEqual([WELCOME]);
  });

  it("starts the quiet period at the show, so the rest of a burst carries no sound of either kind", () => {
    const { mail, download, shownSounds, silent, played, pass } = setup(
      {},
      { files: ready() }
    );

    mail();
    mail();
    pass(SOUND_QUIET_PERIOD - 1);
    download();
    pass(1);
    mail();

    expect([shownSounds, silent, played()]).toStrictEqual([
      [WELCOME, undefined, undefined, WELCOME],
      [false, true, true, false],
      [],
    ]);
  });

  it("carries none while the hold is on, nor for old mail", () => {
    const { mail, shownSounds, silent, played, sleep, touch, pass, now } =
      setup({}, { files: ready() });

    sleep();
    mail(now());
    pass(WAKE_HOLD);
    touch();
    mail(now() - OLD_MAIL - 1);

    expect([shownSounds, silent, played()]).toStrictEqual([
      [undefined, undefined],
      [true, true],
      [],
    ]);
  });

  it("is never used for a sound the person asked for, which the shell plays whatever the system's state", () => {
    const { askedMail, shownSounds, played } = setup({}, { files: ready() });

    askedMail();

    expect([shownSounds, played()]).toStrictEqual([[undefined], ["welcome"]]);
  });

  it("is never used for the system's own sound or none", () => {
    const system = setup({ notificationSound: "system" }, { files: ready() });
    const none = setup({ notificationSound: "none" }, { files: ready() });

    system.mail();
    none.mail();

    expect([
      system.shownSounds,
      system.silent,
      none.shownSounds,
      none.silent,
    ]).toStrictEqual([[undefined], [false], [undefined], [true]]);
  });

  it("plays in the shell once the system fails the notification for another reason than its settings, logged without the file", () => {
    const { mail, failSound, logs, requests } = setup(
      { notificationSoundVolume: 0.4 },
      { files: new Map([["welcome 0.4", WELCOME]]) }
    );

    mail();
    failSound(0, "failed");

    expect([logs, requests]).toStrictEqual([
      ["toast-xml-failed sound=welcome"],
      [{ sound: "welcome", volume: 0.4 }],
    ]);
  });

  it("plays nothing when the system's settings refuse the notification, as with the app's notifications switched off, and frees the quiet period", () => {
    const { mail, failSound, logs, requests, shownSounds, pass } = setup(
      {},
      { files: ready() }
    );

    mail();
    failSound(0, "settings");
    pass(1000);
    mail();

    expect([logs, requests, shownSounds]).toStrictEqual([
      ["sound-unheard sound=welcome reason=settings"],
      [],
      [WELCOME, WELCOME],
    ]);
  });

  it("decides a failed notification's sound once, however often it is told", () => {
    const { mail, failSound, logs, requests } = setup({}, { files: ready() });

    mail();
    failSound(0, "failed");
    failSound(0, "failed");
    failSound(0, "settings");

    expect([logs, requests]).toStrictEqual([
      ["toast-xml-failed sound=welcome"],
      [{ sound: "welcome", volume: 1 }],
    ]);
  });

  it("only logs a silent replacement that fails after its sound was sent", () => {
    const { mail, failSound, logs, requests } = setup({}, { files: ready() });

    mail();
    failSound(0, "failed");
    failSound(0, "fallbackFailed");

    expect([logs, requests]).toStrictEqual([
      ["toast-xml-failed sound=welcome", "toast-fallback-failed sound=welcome"],
      [{ sound: "welcome", volume: 1 }],
    ]);
  });

  it("gives back its quiet period when the shell's sound after a failure goes unheard", () => {
    const { mail, failSound, settle, shownSounds, pass } = setup(
      {},
      { files: ready() }
    );

    mail();
    failSound(0, "failed");
    settle(0, false);
    pass(1000);
    mail();

    expect(shownSounds).toStrictEqual([WELCOME, WELCOME]);
  });
});
