import { soundMessageSchema } from "#contract/shell-sound.ts";
import type { SoundPlayed } from "#contract/shell-sound.ts";
import type { ShellBridge } from "#contract/shell.ts";
import type { NotificationSound } from "#core/sounds.ts";

import aurora from "./sounds/aurora.wav";
import bead from "./sounds/bead.wav";
import bloom from "./sounds/bloom.wav";
import breath from "./sounds/breath.wav";
import daybreak from "./sounds/daybreak.wav";
import dew from "./sounds/dew.wav";
import drop from "./sounds/drop.wav";
import duet from "./sounds/duet.wav";
import glint from "./sounds/glint.wav";
import halo from "./sounds/halo.wav";
import hush from "./sounds/hush.wav";
import knock from "./sounds/knock.wav";
import letter from "./sounds/letter.wav";
import nod from "./sounds/nod.wav";
import pair from "./sounds/pair.wav";
import sip from "./sounds/sip.wav";
import sunrise from "./sounds/sunrise.wav";
import tide from "./sounds/tide.wav";
import welcome from "./sounds/welcome.wav";

/**
 * The one place a sound's name becomes a file; main never names a path. Each
 * is a URL the build hashes, fetched only when its sound first plays.
 */
const SOUND_FILES: Record<NotificationSound, string> = {
  welcome,
  sunrise,
  bloom,
  duet,
  aurora,
  daybreak,
  halo,
  letter,
  tide,
  knock,
  dew,
  bead,
  nod,
  sip,
  breath,
  drop,
  pair,
  glint,
  hush,
};

/**
 * The most a request may be off main's clock and still play. Requests held in
 * a renderer frozen by sleep all come out at wake, which main's own cancel
 * would reach only after, and would play as one loud pile. It sits under
 * main's two seconds to answer and far above a message's hop to the idle
 * shell.
 */
export const SOUND_STALE_MS = 1000;

interface Playable {
  volume: number;
  play: () => Promise<void>;
}

/**
 * Plays each sound main asks for that `soundMessageSchema` accepts, telling
 * main whether it started, refuses one sent more than `SOUND_STALE_MS` from
 * now, and ignores the rest, which main then counts as unanswered. Returns
 * what stops listening.
 */
export const playSounds = (
  bridge: Pick<ShellBridge, "onSound" | "soundPlayed">,
  createAudio: (src: string) => Playable = (src) => new Audio(src),
  log: (message: string) => void = console.error,
  now: () => number = Date.now
) => {
  const play = async (payload: unknown) => {
    const message = soundMessageSchema.safeParse(payload);

    if (!message.success) {
      log("Ignored a malformed sound request");

      return;
    }

    const { id, sound, volume, sentAt } = message.data;

    if (Math.abs(now() - sentAt) > SOUND_STALE_MS) {
      bridge.soundPlayed({
        id,
        played: false,
        stale: true,
      } satisfies SoundPlayed);

      return;
    }

    const audio = createAudio(SOUND_FILES[sound]);

    audio.volume = volume;

    try {
      await audio.play();
    } catch (error) {
      log(
        `The ${sound} sound did not play: ${error instanceof Error ? error.message : String(error)}`
      );
      bridge.soundPlayed({ id, played: false } satisfies SoundPlayed);

      return;
    }

    bridge.soundPlayed({ id, played: true } satisfies SoundPlayed);
  };

  return bridge.onSound((payload) => {
    void play(payload);
  });
};
