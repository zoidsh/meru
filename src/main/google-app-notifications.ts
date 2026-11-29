import {
  GOOGLE_APP_CHANNELS,
  GOOGLE_APP_NOTIFICATION_SCHEMA,
} from "#contract/google-app.ts";
import type { GoogleAppNotification } from "#contract/google-app.ts";
import { appForUrl, findApp } from "#core/apps.ts";
import type { App } from "#core/apps.ts";
import { googleAppNotice } from "#core/google-app-notifications.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import { decideNotification, momentOf } from "#core/notification-gate.ts";
import type { SettingKey, SettingValue } from "#core/settings.ts";
import { enabledProfiles } from "#core/state.ts";
import type { DoNotDisturb, State } from "#core/state.ts";
import { findTab } from "#core/tabs.ts";
import type { TabKey } from "#core/tabs.ts";
import type { Ipc, IpcSender } from "#platform/ipc.ts";
import type { ShownNotification } from "#platform/notifications.ts";

import type { SoundingNotifier } from "./notification-sounds.ts";
import { profileDisplayName } from "./profile-copy.ts";
import { senderFields } from "./senders.ts";
import type { SenderRegistry } from "./senders.ts";

export interface GoogleAppNotificationsDeps {
  ipc: Pick<Ipc, "on">;
  senders: Pick<SenderRegistry, "identify" | "onDropped">;
  /** The registry, or the suite's stand-ins. */
  apps: readonly App[];
  /** Shared with every other kind, so their sounds keep one quiet period. */
  notifier: SoundingNotifier;
  /** Read as each notification is made; with a profile, that profile's value. */
  setting: <Key extends SettingKey>(
    key: Key,
    profileId?: string
  ) => SettingValue<Key>;
  state: () => State;
  /** Whether the system shows a subtitle, as macOS does. */
  hasSubtitle: boolean;
  /** As the state holds it; one that has ended holds nothing. */
  doNotDisturb: () => DoNotDisturb | undefined;
  now: () => Date;
  /** Shows the tab: its own window, or the main window with its profile selected. */
  show: (key: TabKey) => void;
  log: Log;
}

const tagKey = (webContentsId: number, tag: string) =>
  `${webContentsId}\n${tag}`;

interface Source {
  webContentsId: number;
  key: TabKey;
  app: App;
}

/**
 * Shows, as one of Meru's own, each notification a Google app's page hands
 * over through its preload: only from the main frame of a tab's view, on an
 * origin of the tab's app, an app given notifications. It names the app and,
 * with two or more profiles, the profile; a click shows its tab, and one with
 * the tag of an earlier one from the same page takes that one's place. Its
 * switch, Do Not Disturb and the profile's quiet hours hold it. It plays the
 * other notifications' sound, unless the page asked for none or the app
 * plays its own. Nothing of its text is logged.
 */
export const serveGoogleAppNotifications = ({
  ipc,
  senders,
  apps,
  notifier,
  setting,
  state,
  hasSubtitle,
  doNotDisturb,
  now,
  show,
  log,
}: GoogleAppNotificationsDeps) => {
  /** Each shown one that has a tag, by its page and tag. */
  const tagged = new Map<string, ShownNotification>();

  const sourceOf = (sender: IpcSender): Source | undefined => {
    const identity = senders.identify(sender.webContentsId);

    if (identity?.role !== "content-view" || !sender.isMainFrame) {
      return undefined;
    }

    const key = { profileId: identity.profileId, tabId: identity.tabId };
    const tab = findTab(state(), key);
    const app = tab && findApp(apps, tab.app);

    return app?.permissions.includes("notifications") &&
      sender.origin !== undefined &&
      appForUrl(apps, sender.origin)?.id === app.id
      ? { webContentsId: sender.webContentsId, key, app }
      : undefined;
  };

  const notify = (
    { webContentsId, key, app }: Source,
    notification: GoogleAppNotification
  ) => {
    const { profileId } = key;
    const fields = {
      app: scrub.token(app.id),
      profile: scrub.profile(profileId),
    };
    const decision = decideNotification({
      kind: "googleApp",
      notifications: setting("googleAppNotifications"),
      quietHours: setting("quietHours", profileId),
      doNotDisturb: doNotDisturb(),
      now: momentOf(now()),
    });

    if (!decision.show) {
      log("google-app-notification-held", {
        ...fields,
        reason: decision.reason,
      });

      return;
    }

    const current = state();
    const profile = current.profiles.find(
      (candidate) => candidate.id === profileId
    );
    const content = googleAppNotice(app.name, notification, {
      profileName:
        profile && enabledProfiles(current).length > 1
          ? profileDisplayName(profile)
          : undefined,
      hasSubtitle,
    });
    const tag =
      notification.tag === undefined || notification.tag === ""
        ? undefined
        : tagKey(webContentsId, notification.tag);

    if (tag !== undefined) {
      tagged.get(tag)?.close();
      tagged.delete(tag);
    }

    const shown = notifier.show(
      notification.requireInteraction
        ? { ...content, timeoutType: "never" }
        : content,
      {
        onClick: () => {
          show(key);
        },
        onGone: () => {
          if (tag !== undefined && tagged.get(tag) === shown) {
            tagged.delete(tag);
          }
        },
      },
      {
        role: "other",
        silent: app.soundsItsNotifications || notification.silent === true,
      }
    );

    if (shown && tag !== undefined) {
      tagged.set(tag, shown);
    }

    log("google-app-notification-shown", fields);
  };

  ipc.on(GOOGLE_APP_CHANNELS.notification, (sender, payload) => {
    const source = sourceOf(sender);

    if (!source) {
      log("google-app-notification-refused", {
        ...senderFields(sender),
        reason: "sender",
      });

      return;
    }

    const parsed = GOOGLE_APP_NOTIFICATION_SCHEMA.safeParse(payload);

    if (!parsed.success) {
      log("google-app-notification-refused", {
        ...senderFields(sender),
        reason: "payload",
      });

      return;
    }

    notify(source, parsed.data);
  });

  // A page gone takes its tags with it; what it showed stays shown.
  senders.onDropped((webContentsId) => {
    for (const tag of tagged.keys()) {
      if (tag.startsWith(`${webContentsId}\n`)) {
        tagged.delete(tag);
      }
    }
  });
};

export interface TabShowerDeps {
  state: () => State;
  /** Whether the tab's page is in a window of its own. */
  inOwnWindow: (key: TabKey) => boolean;
  showOwnWindow: (key: TabKey) => void;
  selectTab: (key: TabKey) => Promise<unknown>;
  selectProfile: (profileId: string) => Promise<unknown>;
  /** Puts the tabs back in place of the unified inbox, if it is open. */
  closeInbox: () => void;
  /** Brings the main window forward, unless the background flags hold it back. */
  revealMainWindow: () => void;
  log: Log;
}

/**
 * Shows a tab from outside its page, as a notification's click asks: its own
 * window, or else the main window with the tab and its profile selected and
 * the unified inbox closed. A tab closed or a profile turned off since shows
 * nothing.
 */
export const createTabShower =
  ({
    state,
    inOwnWindow,
    showOwnWindow,
    selectTab,
    selectProfile,
    closeInbox,
    revealMainWindow,
    log,
  }: TabShowerDeps) =>
  async (key: TabKey) => {
    const listed = () =>
      enabledProfiles(state()).some(
        (profile) => profile.id === key.profileId
      ) && findTab(state(), key) !== undefined;

    if (!listed()) {
      return;
    }

    if (inOwnWindow(key)) {
      showOwnWindow(key);

      return;
    }

    try {
      await selectTab(key);
      await selectProfile(key.profileId);
    } catch (error) {
      log("tab-show-failed", {
        tab: scrub.tab(key),
        error: scrub.error(error),
      });

      return;
    }

    // Closed or turned off while it was being selected.
    if (!listed()) {
      return;
    }

    closeInbox();
    revealMainWindow();
  };
