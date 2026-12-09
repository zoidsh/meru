import { soundMessageSchema } from "#contract/shell-sound.ts";
import type { SoundPlayed } from "#contract/shell-sound.ts";
import type { ShellBridge } from "#contract/shell.ts";
import type { NotificationSound } from "#core/sounds.ts";

/**
 * A sound's file, under its own name beside the shell's page, where the build
 * copies it and the dev server serves it from the source, fetched only when
 * the sound first plays. Main reads the same files.
 */
const soundFile = (sound: NotificationSound) => `sounds/${sound}.wav`;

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

    const audio = createAudio(soundFile(sound));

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
