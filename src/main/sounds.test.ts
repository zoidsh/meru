import { delay as wait } from "es-toolkit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SHELL_CHANNELS } from "#contract/shell-channels.ts";
import { recordInto } from "#core/log.fake.ts";
import type { IpcSender } from "#platform/ipc.ts";
import type { QuietReading, SystemQuiet } from "#platform/system-quiet.ts";

import { SOUND_REPLY_MS, createSoundOutput } from "./sounds.ts";

const SHELL_ORIGIN = "meru-app://shell";
const SHELL: IpcSender = {
  webContentsId: 7,
  isMainFrame: true,
  origin: SHELL_ORIGIN,
};

/** A desktop whose Do Not Disturb reads as `reading` says, after `delay` ms. */
const fakeSystemQuiet = (
  reading: { current: QuietReading },
  delay = 0
): SystemQuiet => ({
  desktop: "gnome",
  read: async () => {
    await wait(delay);

    return reading.current;
  },
});

const setup = ({
  background = false,
  delivered = true,
  systemQuiet,
}: {
  background?: boolean;
  delivered?: boolean;
  systemQuiet?: SystemQuiet;
} = {}) => {
  const sent: unknown[][] = [];
  const logs: string[] = [];
  const settled: boolean[] = [];
  const listeners = new Map<
    string,
    (sender: IpcSender, payload: unknown) => void
  >();
  const output = createSoundOutput({
    ipc: {
      send: (...args) => {
        sent.push(args);

        return delivered;
      },
      on: (channel, listener) => {
        listeners.set(channel, listener);
      },
    },
    shellId: 7,
    shellOrigin: SHELL_ORIGIN,
    background,
    systemQuiet,
    log: recordInto(logs),
  });

  return {
    output,
    sent,
    logs,
    settled,
    listening: () => [...listeners.keys()],
    play: (sound: "welcome" | "duet" = "welcome") => {
      output.play({ sound, volume: 0.5 }, (heard) => {
        settled.push(heard);
      });
    },
    reply: (payload: unknown, sender: IpcSender = SHELL) => {
      listeners.get(SHELL_CHANNELS.soundPlayed)?.(sender, payload);
    },
  };
};

describe(createSoundOutput, () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends each sound, numbered and stamped with when it was sent, to the shell's main frame on the shell's origin alone", () => {
    const { output, sent, logs, play } = setup();

    vi.setSystemTime(1000);
    play();
    vi.setSystemTime(1500);
    play("duet");

    expect([output.quiet, sent, logs]).toStrictEqual([
      false,
      [
        [
          7,
          SHELL_CHANNELS.sound,
          { id: 0, sound: "welcome", volume: 0.5, sentAt: 1000 },
          { mainFrameOrigin: SHELL_ORIGIN },
        ],
        [
          7,
          SHELL_CHANNELS.sound,
          { id: 1, sound: "duet", volume: 0.5, sentAt: 1500 },
          { mainFrameOrigin: SHELL_ORIGIN },
        ],
      ],
      [],
    ]);
  });

  it("counts a sound unsent, with the shell gone or elsewhere, as unheard at once", () => {
    const { settled, logs, play } = setup({ delivered: false });

    play();

    expect([settled, logs]).toStrictEqual([
      [false],
      ["sound-unheard sound=welcome reason=unsent"],
    ]);
  });

  it("counts a sound the shell says did not play as unheard", () => {
    const { settled, logs, play, reply } = setup();

    play();
    reply({ id: 0, played: false });

    expect([settled, logs]).toStrictEqual([
      [false],
      ["sound-unheard sound=welcome reason=failed"],
    ]);
  });

  it("gives nothing back for a sound the shell refused as stale, in time or late", () => {
    const { settled, logs, play, reply } = setup();

    play();
    reply({ id: 0, played: false, stale: true });
    play();
    vi.advanceTimersByTime(2500);
    reply({ id: 1, played: false, stale: true });

    expect([settled, logs]).toStrictEqual([
      [false],
      [
        "sound-stale sound=welcome",
        "sound-unheard sound=welcome reason=unanswered",
        "sound-stale sound=welcome",
      ],
    ]);
  });

  it("says nothing of a sound the shell says played in time", () => {
    const { settled, logs, play, reply } = setup();

    play();
    vi.advanceTimersByTime(SOUND_REPLY_MS - 1);
    reply({ id: 0, played: true });
    vi.advanceTimersByTime(10_000);

    expect([settled, logs]).toStrictEqual([[], []]);
  });

  it("counts a sound unanswered within two seconds as unheard", () => {
    const { settled, logs, play } = setup();

    play();
    vi.advanceTimersByTime(SOUND_REPLY_MS - 1);

    expect(settled).toStrictEqual([]);

    vi.advanceTimersByTime(1);

    expect([settled, logs]).toStrictEqual([
      [false],
      ["sound-unheard sound=welcome reason=unanswered"],
    ]);
  });

  it("counts a sound that starts after the window as heard after all", () => {
    const { settled, logs, play, reply } = setup();

    play();
    vi.advanceTimersByTime(2500);
    reply({ id: 0, played: true });

    expect([settled, logs]).toStrictEqual([
      [false, true],
      [
        "sound-unheard sound=welcome reason=unanswered",
        "sound-late sound=welcome",
      ],
    ]);
  });

  it("ignores a late reply that it did not play", () => {
    const { settled, play, reply } = setup();

    play();
    vi.advanceTimersByTime(2500);
    reply({ id: 0, played: false });

    expect(settled).toStrictEqual([false]);
  });

  it("ignores a start reported once the quiet period it could restore has ended", () => {
    const { settled, logs, play, reply } = setup();

    play();
    vi.advanceTimersByTime(5000);
    reply({ id: 0, played: true });

    expect([settled, logs]).toStrictEqual([
      [false],
      ["sound-unheard sound=welcome reason=unanswered"],
    ]);
  });

  it("ignores a reply from another page, a subframe, another origin, or for a sound it never sent", () => {
    const { settled, play, reply } = setup();

    play();
    reply({ id: 0, played: false }, { ...SHELL, webContentsId: 8 });
    reply({ id: 0, played: false }, { ...SHELL, isMainFrame: false });
    reply({ id: 0, played: false }, { ...SHELL, origin: "https://evil.test" });
    reply({ id: 0, played: false }, { ...SHELL, origin: undefined });
    reply({ id: 1, played: false });

    expect(settled).toStrictEqual([]);
  });

  it("ignores a malformed reply, or one with a key more", () => {
    const { settled, play, reply } = setup();

    play();

    for (const payload of [
      { id: 0, played: "no" },
      { id: -1, played: false },
      { id: 0.5, played: false },
      { id: "0", played: false },
      { played: false },
      { id: 0, played: false, extra: 1 },
      "0",
      undefined,
    ]) {
      reply(payload);
    }

    expect(settled).toStrictEqual([]);
  });

  it("under the background flag sends nothing, listens for nothing, settles nothing, and keeps notifications silent", () => {
    const { output, sent, logs, settled, listening, play } = setup({
      background: true,
    });

    play("duet");
    vi.advanceTimersByTime(10_000);

    expect([output.quiet, sent, logs, settled, listening()]).toStrictEqual([
      true,
      [],
      ["sound-held sound=duet reason=background"],
      [],
      [],
    ]);
  });

  it("holds each sound while the desktop's Do Not Disturb is on, unheard, logged once until a sound is sent", async () => {
    const reading: { current: QuietReading } = { current: { quiet: true } };
    const { sent, logs, settled, play } = setup({
      systemQuiet: fakeSystemQuiet(reading),
    });

    play();
    play("duet");
    await vi.advanceTimersByTimeAsync(0);

    const whileQuiet = [sent.length, [...settled], [...logs]];

    reading.current = { quiet: false };
    play();
    await vi.advanceTimersByTimeAsync(0);
    reading.current = { quiet: true };
    play("duet");
    await vi.advanceTimersByTimeAsync(0);

    expect([whileQuiet, sent.length, settled, logs]).toStrictEqual([
      [0, [false, false], ["sound-held sound=welcome reason=system-quiet"]],
      1,
      [false, false, false],
      [
        "sound-held sound=welcome reason=system-quiet",
        "sound-held sound=duet reason=system-quiet",
      ],
    ]);
  });

  it("sends a sound the person asked for at once, whatever the desktop's Do Not Disturb says", () => {
    const { output, sent, logs } = setup({
      systemQuiet: fakeSystemQuiet({ current: { quiet: true } }),
    });

    output.play({ sound: "duet", volume: 1 }, undefined, true);

    expect([sent.length, logs]).toStrictEqual([1, []]);
  });

  it("stamps a sound sent after the read with when the read ended, so the shell never counts the read's time against it", async () => {
    const { sent, play } = setup({
      systemQuiet: fakeSystemQuiet({ current: { quiet: false } }, 400),
    });

    vi.setSystemTime(1000);
    play();
    await vi.advanceTimersByTimeAsync(399);

    const during = sent.length;

    await vi.advanceTimersByTimeAsync(1);

    expect([during, sent]).toStrictEqual([
      0,
      [
        [
          7,
          SHELL_CHANNELS.sound,
          { id: 0, sound: "welcome", volume: 0.5, sentAt: 1400 },
          { mainFrameOrigin: SHELL_ORIGIN },
        ],
      ],
    ]);
  });

  it("sends the sound when the desktop cannot be read, and logs that once in a run", async () => {
    const { sent, logs, play } = setup({
      systemQuiet: fakeSystemQuiet({
        current: { quiet: false, failure: "missing" },
      }),
    });

    play();
    await vi.advanceTimersByTimeAsync(0);
    play();
    await vi.advanceTimersByTimeAsync(0);

    expect([sent.length, logs]).toStrictEqual([
      2,
      ["system-quiet-unread desktop=gnome reason=missing"],
    ]);
  });

  it("logs an unheard sound given nothing to settle", () => {
    const { output, logs } = setup({ delivered: false });

    expect(() => {
      output.play({ sound: "duet", volume: 1 });
    }).not.toThrow();
    expect(logs).toStrictEqual(["sound-unheard sound=duet reason=unsent"]);
  });
});
