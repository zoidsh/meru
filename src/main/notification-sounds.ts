import type { SoundRequest } from "#contract/shell-sound.ts";
import type { Log } from "#core/log.ts";
import type { SettingKey, SettingValue } from "#core/settings.ts";
import { decideSound, sounds } from "#core/sounds.ts";
import type { SoundRole } from "#core/sounds.ts";
import type {
  NotificationContent,
  NotificationEvents,
  Notifier,
  ShownNotification,
} from "#platform/notifications.ts";

import type { SoundFiles } from "./sound-files.ts";
import type { SoundOutput } from "./sounds.ts";

export interface SoundOptions {
  /** New mail's sound is `profileId`'s; any other role's is the app's. */
  role: SoundRole;
  profileId?: string | undefined;
  /**
   * Asked for by the person, so it always sounds and starts no quiet period:
   * it neither waits on another's sound nor silences the next.
   */
  asked?: boolean | undefined;
  /**
   * Shown with no sound at all, as a page asked or as an app that sounds its
   * own wants, so it neither waits on another's sound nor silences the next.
   */
  silent?: boolean | undefined;
}

export interface SoundingNotifier {
  show: (
    content: Omit<NotificationContent, "silent" | "sound">,
    events: NotificationEvents,
    options: SoundOptions
  ) => ShownNotification | undefined;
}

/**
 * Shows every kind of notification with the sound its role's setting and the
 * quiet period since the last sound give it, across every role and profile,
 * so notifications shown together make one sound. The quiet period starts as
 * the sound is sent, since a burst shows long before the shell could reply.
 * A sound whose file `files` has ready goes with the notification for the
 * system to play, nothing sent to the shell unless the system fails to show
 * it; one asked for always plays in the shell. While the system sleeps it
 * shows none, of any kind, and asks for no sound: each is dropped, never
 * shown later.
 */
export const createSoundingNotifier = ({
  notifier,
  setting,
  now,
  output,
  files,
  asleep,
  log,
}: {
  notifier: Notifier;
  /** Read as each notification is made; with a profile, that profile's value. */
  setting: <Key extends SettingKey>(
    key: Key,
    profileId?: string
  ) => SettingValue<Key>;
  now: () => Date;
  output: SoundOutput;
  /** Where the system plays Meru's sound itself; none plays it in the shell. */
  files?: SoundFiles | undefined;
  /** Whether the system sleeps, between its suspend and its resume. */
  asleep: () => boolean;
  log: Log;
}): SoundingNotifier => {
  let lastSoundAt: number | undefined;

  /**
   * Unheard, a sound gives back its quiet period, but never a later sound's;
   * starting late, it takes it again unless a later sound holds one.
   */
  const settleFor =
    (time: number, before: number | undefined) => (heard: boolean) => {
      if (!heard && lastSoundAt === time) {
        lastSoundAt = before;
      } else if (heard && (lastSoundAt === undefined || lastSoundAt < time)) {
        lastSoundAt = time;
      }
    };

  /**
   * The file the system plays the sound from, holding it back under its own
   * Do Not Disturb, once the file is ready; never for one asked for, which
   * plays whatever the system's state.
   */
  const systemFile = (
    request: SoundRequest | undefined,
    asked: boolean | undefined
  ) =>
    request && !asked && !output.quiet
      ? files?.ready(request.sound, request.volume)
      : undefined;

  /**
   * What a toast that failed to carry its sound leaves due, decided once: no
   * sound when the person switched the app's notifications off, else the
   * shell's. A silent replacement that fails after is only logged, since its
   * sound may already be playing.
   */
  const soundFailedFor = (
    request: SoundRequest,
    settle: (heard: boolean) => void
  ): NonNullable<NotificationEvents["onSoundFailed"]> => {
    let decided = false;

    return (reason) => {
      if (reason === "fallbackFailed") {
        log("toast-fallback-failed", { sound: request.sound });

        return;
      }

      if (decided) {
        return;
      }

      decided = true;

      if (reason === "settings") {
        log("sound-unheard", { sound: request.sound, reason: "settings" });
        settle(false);
      } else {
        log("toast-xml-failed", { sound: request.sound });
        output.play(request, settle);
      }
    };
  };

  return {
    show: (content, events, { role, profileId, asked, silent }) => {
      if (asleep()) {
        log("notification-dropped", { role, reason: "asleep" });

        return;
      }

      if (silent) {
        return notifier.show({ ...content, silent: true }, events);
      }

      const time = now().getTime();
      const choice =
        role === "newEmail"
          ? setting("notificationSound", profileId)
          : setting("otherNotificationSound");
      const sound = decideSound(choice, time, asked ? undefined : lastSoundAt);
      const startsQuietPeriod = sounds(sound) && !asked;
      const settle = settleFor(time, lastSoundAt);
      const request = sound.play && {
        sound: sound.play,
        volume: setting("notificationSoundVolume"),
      };
      const file = systemFile(request, asked);
      const notification =
        request && file
          ? notifier.show(
              { ...content, silent: false, sound: file },
              {
                ...events,
                onSoundFailed: soundFailedFor(request, settle),
              }
            )
          : notifier.show(
              { ...content, silent: output.quiet || sound.silent },
              events
            );

      // None shown makes no sound.
      if (!notification) {
        return notification;
      }

      if (startsQuietPeriod) {
        lastSoundAt = time;
      }

      if (request && !file) {
        output.play(request, startsQuietPeriod ? settle : undefined, asked);
      }

      return notification;
    },
  };
};
