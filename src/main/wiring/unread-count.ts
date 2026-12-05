import type { MailPoller } from "../mail.ts";
import type { Profiles } from "../profiles.ts";
import type { SenderRegistry } from "../senders.ts";
import type { SettingsStore } from "../settings.ts";
import { createUnreadCounts } from "../unread-count.ts";

/**
 * Each profile's count as shown, from its feed and its Gmail page's count
 * beside Inbox as its unread count preference has it, which the shell, the
 * tray and the badge show in place of the feed's.
 */
export const wireUnreadCount = ({
  mail,
  settings,
  profiles,
  senders,
}: {
  mail: MailPoller;
  settings: SettingsStore;
  profiles: Pick<Profiles, "get">;
  senders: SenderRegistry;
}) =>
  createUnreadCounts({
    mail,
    section: (profileId) => settings.get("unreadCountSection", profileId),
    onSectionChange: (listener) => {
      settings.onChange("unreadCountSection", listener);
    },
    profileIds: () => profiles.get().profiles.map((profile) => profile.id),
    senders,
  });
