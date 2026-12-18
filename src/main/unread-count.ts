import type { UnreadCountSection } from "#core/settings.ts";
import type { TabKey } from "#core/tabs.ts";
import { isNavSplit, parseNavCount, shownUnread } from "#core/unread-count.ts";
import type { NavSplit } from "#core/unread-count.ts";

import type { Mail, MailPoller } from "./mail.ts";
import type { SenderRegistry } from "./senders.ts";

export interface UnreadCountsDeps {
  mail: Pick<MailPoller, "mail" | "onChange">;
  /** Whether unread badges show at all, as it reads now. */
  badges: () => boolean;
  /** The profile's unread count preference as it reads now. */
  section: (profileId: string) => UnreadCountSection;
  /**
   * Called after each change of either, any profile's preference included.
   */
  onPreferencesChange: (listener: () => void) => void;
  /** The listed profiles, whose shown counts are compared on each change. */
  profileIds: () => readonly string[];
  senders: Pick<SenderRegistry, "onDropped">;
}

/**
 * Each profile's count as shown, none while unread badges are off: the
 * feed's, or, under First section only, the first of the two counts its Gmail
 * page last showed beside Inbox. The page's two counts are held in memory alone, through a reload of the page,
 * until its next report of something else, its view going, or the feed
 * reading signed out; while they are held no poll changes the count shown.
 */
export const createUnreadCounts = ({
  mail,
  badges,
  section,
  onPreferencesChange,
  profileIds,
  senders,
}: UnreadCountsDeps) => {
  /** Each profile's two counts, with the view whose page showed them. */
  const splits = new Map<string, { webContentsId: number; split: NavSplit }>();
  const listeners = new Set<() => void>();

  const shownOf = (profileId: string) =>
    shownUnread({
      badges: badges(),
      section: section(profileId),
      feed: mail.mail(profileId),
      split: splits.get(profileId)?.split,
    });

  const shownNow = () =>
    new Map(profileIds().map((profileId) => [profileId, shownOf(profileId)]));

  let shown = shownNow();

  /** Tells the listeners when any listed profile's count shown changed. */
  const compare = () => {
    const next = shownNow();
    const changed =
      next.size !== shown.size ||
      [...next].some(
        ([profileId, count]) =>
          !shown.has(profileId) || shown.get(profileId) !== count
      );

    shown = next;

    if (changed) {
      for (const listener of listeners) {
        listener();
      }
    }
  };

  senders.onDropped((webContentsId) => {
    for (const [profileId, held] of splits) {
      if (held.webContentsId === webContentsId) {
        splits.delete(profileId);
      }
    }

    compare();
  });

  mail.onChange(() => {
    for (const profileId of splits.keys()) {
      if (mail.mail(profileId).status === "signedOut") {
        splits.delete(profileId);
      }
    }

    compare();
  });

  onPreferencesChange(compare);

  return {
    /**
     * Takes what the profile's Gmail page shows beside Inbox: two counts are
     * held, one or none let go.
     */
    report: (webContentsId: number, key: TabKey, text: string) => {
      const count = parseNavCount(text);

      if (isNavSplit(count)) {
        splits.set(key.profileId, { webContentsId, split: count });
      } else {
        splits.delete(key.profileId);
      }

      compare();
    },
    /** The profile's mail as the shell shows it, its count the one shown. */
    mail: (profileId: string): Mail => ({
      status: mail.mail(profileId).status,
      unreadCount: shownOf(profileId),
    }),
    /** Called when any listed profile's count shown changes. */
    onChange: (listener: () => void) => {
      listeners.add(listener);
    },
  };
};

export type UnreadCounts = ReturnType<typeof createUnreadCounts>;
