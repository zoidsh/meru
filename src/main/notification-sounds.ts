import type { SettingKey, SettingValue } from "#core/settings.ts";
import { decideSound, sounds } from "#core/sounds.ts";
import type { SoundRole } from "#core/sounds.ts";
import type {
  NotificationContent,
  NotificationEvents,
  Notifier,
  ShownNotification,
} from "#platform/notifications.ts";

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
    content: Omit<NotificationContent, "silent">,
    events: NotificationEvents,
    options: SoundOptions
  ) => ShownNotification | undefined;
}

/**
 * Shows every kind of notification with the sound its role's setting and the
 * quiet period since the last sound give it, across every role and profile,
 * so notifications shown together make one sound. The quiet period starts as
 * the sound is sent, since a burst shows long before the shell could reply.
 */
export const createSoundingNotifier = ({
  notifier,
  setting,
  now,
  output,
}: {
  notifier: Notifier;
  /** Read as each notification is made; with a profile, that profile's value. */
  setting: <Key extends SettingKey>(
    key: Key,
    profileId?: string
  ) => SettingValue<Key>;
  now: () => Date;
  output: SoundOutput;
}): SoundingNotifier => {
  let lastSoundAt: number | undefined;

  return {
    show: (content, events, { role, profileId, asked, silent }) => {
      if (silent) {
        return notifier.show({ ...content, silent: true }, events);
      }

      const time = now().getTime();
      const sound = decideSound(
        role === "newEmail"
          ? setting("notificationSound", profileId)
          : setting("otherNotificationSound"),
        time,
        asked ? undefined : lastSoundAt
      );
      const notification = notifier.show(
        { ...content, silent: output.quiet || sound.silent },
        events
      );

      // None shown makes no sound.
      if (!notification) {
        return notification;
      }

      const startsQuietPeriod = sounds(sound) && !asked;
      const before = lastSoundAt;

      if (startsQuietPeriod) {
        lastSoundAt = time;
      }

      // Unheard, it gives back its quiet period, but never a later sound's;
      // starting late, it takes it again unless a later sound holds one.
      const settle = (heard: boolean) => {
        if (!heard && lastSoundAt === time) {
          lastSoundAt = before;
        } else if (heard && (lastSoundAt === undefined || lastSoundAt < time)) {
          lastSoundAt = time;
        }
      };

      if (sound.play) {
        output.play(
          {
            sound: sound.play,
            volume: setting("notificationSoundVolume"),
          },
          startsQuietPeriod ? settle : undefined
        );
      }

      return notification;
    },
  };
};
