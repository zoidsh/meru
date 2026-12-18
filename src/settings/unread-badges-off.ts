import { t } from "@lingui/core/macro";

/** What a row that only matters while unread badges show says while they don't. */
export const unreadBadgesOffReason = () =>
  t({
    message: "Turn on Show unread badges in Appearance first.",
    comment:
      "Description of a setting in Settings while Show unread badges, the switch on the Appearance page it depends on, is off; it says what to do to use the setting",
  });
