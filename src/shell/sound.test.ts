import { delay } from "es-toolkit";
import { describe, expect, it } from "vitest";

import { NOTIFICATION_SOUNDS } from "#core/sounds.ts";

import { SOUND_STALE_MS, playSounds } from "./sound.ts";

/** The shell's clock throughout; main's `sentAt` is set against it. */
const NOW = Date.UTC(2026, 11, 8, 9);

const setup = ({ fails = false } = {}) => {
  let deliver: ((request: unknown) => void) | undefined;
  let stopped = false;
  const played: { src: string; volume: number }[] = [];
  // Replies and log lines in the order they came.
  const events: unknown[] = [];
  const logs: string[] = [];
  const stop = playSounds(
    {
      onSound: (listener) => {
        deliver = listener;

        return () => {
          stopped = true;
        };
      },
      soundPlayed: (reply) => {
        events.push(reply);
      },
    },
    (src) => {
      const audio = {
        volume: 1,
        play: () => {
          played.push({ src, volume: audio.volume });

          return fails
            ? Promise.reject(new Error("NotAllowedError"))
            : Promise.resolve();
        },
      };

      return audio;
    },
    (message) => {
      logs.push(message);
      events.push(`log: ${message}`);
    },
    () => NOW
  );

  return {
    send: (request: unknown) => deliver?.(request),
    played,
    replies: () => events.filter((event) => typeof event !== "string"),
    events,
    logs,
    stop: () => {
      stop();

      return stopped;
    },
  };
};

const settle = () => delay(0);

describe(playSounds, () => {
  it("plays the named sound's bundled file at the volume asked", () => {
    const { send, played } = setup();

    send({ id: 0, sound: "bloom", volume: 0.4, sentAt: NOW });

    expect(played).toStrictEqual([
      { src: expect.stringMatching(/bloom\.wav$/u), volume: 0.4 },
    ]);
  });

  it("gives each of the nineteen sounds a file of its own, named for it", () => {
    const { send, played } = setup();

    for (const [id, sound] of NOTIFICATION_SOUNDS.entries()) {
      send({ id, sound, volume: 1, sentAt: NOW });
    }

    expect([
      new Set(played.map(({ src }) => src)).size,
      played.every(({ src }, index) =>
        src.endsWith(`${NOTIFICATION_SOUNDS[index]}.wav`)
      ),
    ]).toStrictEqual([19, true]);
  });

  it("ignores a request that names no bundled sound, a path, or a volume out of range", async () => {
    const { send, played, logs, replies } = setup();

    for (const request of [
      { id: 0, sound: "../../secret", volume: 1, sentAt: NOW },
      { id: 0, sound: "system", volume: 1, sentAt: NOW },
      { id: 0, sound: "toString", volume: 1, sentAt: NOW },
      { id: 0, sound: "linen", volume: 1, sentAt: NOW },
      { id: 0, sound: "welcome", volume: 0, sentAt: NOW },
      { id: 0, sound: "welcome", volume: 2, sentAt: NOW },
      { id: 0, sound: "welcome", sentAt: NOW },
      { id: 0, sound: "welcome", volume: 1 },
      { id: 0, sound: "welcome", volume: 1, sentAt: "now" },
      "welcome",
      undefined,
    ]) {
      send(request);
    }
    await settle();

    expect([played, logs.length, replies()]).toStrictEqual([[], 11, []]);
  });

  it("tells main a sound started once its play resolves", async () => {
    const { send, replies } = setup();

    send({ id: 3, sound: "welcome", volume: 1, sentAt: NOW });
    await settle();

    expect(replies()).toStrictEqual([{ id: 3, played: true }]);
  });

  it("logs a sound that did not play, then tells main it did not", async () => {
    const { send, events } = setup({ fails: true });

    send({ id: 4, sound: "duet", volume: 1, sentAt: NOW });
    await settle();

    expect(events).toStrictEqual([
      "log: The duet sound did not play: NotAllowedError",
      { id: 4, played: false },
    ]);
  });

  it("plays and answers nothing for a request without a whole, non-negative id", async () => {
    const { send, played, replies } = setup();

    for (const request of [
      { sound: "welcome", volume: 1, sentAt: NOW },
      { id: -1, sound: "welcome", volume: 1, sentAt: NOW },
      { id: 1.5, sound: "welcome", volume: 1, sentAt: NOW },
      { id: "1", sound: "welcome", volume: 1, sentAt: NOW },
      { id: null, sound: "welcome", volume: 1, sentAt: NOW },
    ]) {
      send(request);
    }
    await settle();

    expect([played, replies()]).toStrictEqual([[], []]);
  });

  it("refuses, as stale, a request sent over a second before now or after it, and plays one just inside", async () => {
    const { send, played, replies } = setup();

    send({
      id: 0,
      sound: "welcome",
      volume: 1,
      sentAt: NOW - SOUND_STALE_MS - 1,
    });
    send({
      id: 1,
      sound: "welcome",
      volume: 1,
      sentAt: NOW + SOUND_STALE_MS + 1,
    });
    send({
      id: 2,
      sound: "bloom",
      volume: 1,
      sentAt: NOW - SOUND_STALE_MS + 1,
    });
    await settle();

    expect([played.map(({ src }) => src), replies()]).toStrictEqual([
      [expect.stringMatching(/bloom\.wav$/u)],
      [
        { id: 0, played: false, stale: true },
        { id: 1, played: false, stale: true },
        { id: 2, played: true },
      ],
    ]);
  });

  it("stops listening when told", () => {
    expect(setup().stop()).toBeTruthy();
  });
});
