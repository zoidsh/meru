import type { Log } from "#core/log.ts";
import type { TabKey } from "#core/tabs.ts";
import { createPageDebuggers } from "#platform/page-debugger.ts";

import { createDarkEmails } from "../dark-emails.ts";
import type { SenderRegistry } from "../senders.ts";
import type { SettingsStore } from "../settings.ts";

/** Dark emails in every Gmail tab's page and the windows it opens. */
export const wireDarkEmails = ({
  senders,
  settings,
  gmailOrigin,
  isGmailTab,
  log,
}: {
  senders: Pick<SenderRegistry, "onRegistered" | "onDropped">;
  settings: Pick<SettingsStore, "get" | "onChange">;
  gmailOrigin: string;
  isGmailTab: (key: TabKey) => boolean;
  log: Log;
}) => {
  const darkEmails = createDarkEmails({
    debuggers: createPageDebuggers(),
    gmailOrigin,
    isGmailTab,
    // A license's recheck tells this listener too.
    on: () => settings.get("extendDarkTheme"),
    log,
  });

  senders.onRegistered(darkEmails.track);
  senders.onDropped(darkEmails.forget);
  settings.onChange("extendDarkTheme", darkEmails.follow);

  return darkEmails;
};
