import { noop } from "es-toolkit";

import type { App } from "#core/apps.ts";
import type { Log } from "#core/log.ts";
import { IMPORTANT_LABEL } from "#core/notification-gate.ts";
import { extractVerificationCode } from "#core/verification-code.ts";
import type { createClipboard } from "#platform/clipboard.ts";

import type { createMailActions } from "../mail-actions.ts";
import type { MailPoller } from "../mail.ts";
import type { SoundingNotifier } from "../notification-sounds.ts";
import { createMailNotifications } from "../notifications.ts";
import type { Profiles } from "../profiles.ts";
import type { SettingsStore } from "../settings.ts";
import type { createShowGmail } from "../show-gmail.ts";
import type { Sleep } from "../sleep.ts";

/**
 * A notification for new mail, with its sound and its actions, where there
 * is a Gmail to open it in, and the test notification Settings asks for.
 */
export const wireNotifications = ({
  isMacOS,
  settings,
  profiles,
  mail,
  gmail,
  mailActions,
  showGmail,
  revealGmail,
  clipboard,
  notifier,
  sleep,
  log,
}: {
  isMacOS: boolean;
  settings: SettingsStore;
  profiles: Profiles;
  mail: MailPoller;
  gmail: App | undefined;
  mailActions: ReturnType<typeof createMailActions> | undefined;
  showGmail: ReturnType<typeof createShowGmail>;
  revealGmail: (profileId: string) => void;
  clipboard: ReturnType<typeof createClipboard>;
  notifier: SoundingNotifier;
  sleep: Sleep;
  log: Log;
}) => {
  if (!gmail || !mailActions) {
    return { showTestNotification: noop };
  }

  const mailNotifications = createMailNotifications({
    notifier,
    clipboard,
    extractCode: extractVerificationCode,
    setting: settings.get,
    state: profiles.get,
    hasSubtitle: isMacOS,
    inbox: gmail.home,
    open: async (profileId, url) => {
      if (!(await showGmail.openMessage(profileId, url))) {
        return;
      }

      // The one place main takes the foreground, since the person asked
      // for it by clicking; never under the background flag.
      revealGmail(profileId);
    },
    act: (profileId, action, messageId) => {
      void mailActions.run(profileId, action, messageId);
    },
    doNotDisturb: () => profiles.get().doNotDisturb,
    now: () => new Date(),
    important: async (profileId) => {
      const outcome = await mail.readLabel(profileId, IMPORTANT_LABEL);

      return outcome.kind === "feed"
        ? new Set(outcome.feed.entries.map((entry) => entry.id))
        : null;
    },
    sleep,
    log,
  });

  // A removed profile's actions stop here, before its data is cleared.
  profiles.onChange(mailActions.follow);
  mail.onPoll((profileId, outcome, startedAt, label) => {
    void mailNotifications.polled(profileId, outcome, label, startedAt);
  });
  profiles.onChange(mailNotifications.follow);

  return { showTestNotification: mailNotifications.showTest };
};
