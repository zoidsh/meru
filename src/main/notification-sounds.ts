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
import type { SoundHold } from "./sound-hold.ts";
import type { SoundOutput } from "./sounds.ts";

/**
 * Mail older than this when found makes no sound: what a poll finds after a
 * long gap came while no one was there to hear it. Ten polls, and the poller's
 * longest backoff.
 */
export const OLD_MAIL = 5 * 60_000;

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
  /** When the mail it tells of arrived, the newest's for several; none for anything else. */
  issued?: number | undefined;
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
 * While `hold` holds sounds, and for mail that came before the last hold ended
 * or longer than `OLD_MAIL` ago, it is shown silent and sends nothing, leaving
 * the quiet period as it was; a sound the person asked for is never held.
 * A sound whose file `files` has ready goes with the notification for the
 * system to play, nothing sent to the shell unless the system fails to show
 * it; one asked for always plays in the shell.
 */
export const createSoundingNotifier = ({
  notifier,
  setting,
  now,
  output,
  files,
  hold,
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
  hold: Pick<SoundHold, "heldSince" | "endedAt">;
  log: Log;
}): SoundingNotifier => {
  let lastSoundAt: number | undefined;
  /** When the hold began whose first held sound was logged. */
  let loggedHold: number | undefined;
  /** Whether an old mail's held sound was logged since a sound last played. */
  let loggedOldMail = false;

  const holdReason = (time: number, issued: number | undefined) => {
    const since = hold.heldSince();

    if (since !== undefined) {
      return { reason: "hold", since } as const;
    }

    const endedAt = hold.endedAt();

    return issued !== undefined &&
      ((endedAt !== undefined && issued < endedAt) || issued < time - OLD_MAIL)
      ? ({ reason: "old-mail" } as const)
      : undefined;
  };

  const logHeld = (held: NonNullable<ReturnType<typeof holdReason>>) => {
    if (held.reason === "hold" && loggedHold !== held.since) {
      loggedHold = held.since;
      log("sound-held", { reason: "hold" });
    } else if (held.reason === "old-mail" && !loggedOldMail) {
      loggedOldMail = true;
      log("sound-held", { reason: "old-mail" });
    }
  };

  const showHeld = (
    content: Omit<NotificationContent, "silent" | "sound">,
    events: NotificationEvents,
    held: NonNullable<ReturnType<typeof holdReason>>
  ) => {
    const notification = notifier.show({ ...content, silent: true }, events);

    if (notification) {
      logHeld(held);
    }

    return notification;
  };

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
    show: (content, events, { role, profileId, asked, silent, issued }) => {
      if (silent) {
        return notifier.show({ ...content, silent: true }, events);
      }

      const time = now().getTime();
      const choice =
        role === "newEmail"
          ? setting("notificationSound", profileId)
          : setting("otherNotificationSound");
      // Only a sound that would otherwise play is held, or logged as held.
      const held =
        asked || output.quiet || choice === "none"
          ? undefined
          : holdReason(time, issued);

      if (held) {
        return showHeld(content, events, held);
      }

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

      if (sounds(sound)) {
        loggedOldMail = false;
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
