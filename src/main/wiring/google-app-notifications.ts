import type { App } from "#core/apps.ts";
import type { Log } from "#core/log.ts";
import { tabKey } from "#core/tabs.ts";
import type { TabKey } from "#core/tabs.ts";
import type { Ipc } from "#platform/ipc.ts";

import {
  createTabShower,
  serveGoogleAppNotifications,
} from "../google-app-notifications.ts";
import type { SoundingNotifier } from "../notification-sounds.ts";
import type { Profiles } from "../profiles.ts";
import type { SenderRegistry } from "../senders.ts";
import type { SettingsStore } from "../settings.ts";
import type { createShellWindow } from "../shell-window.ts";
import type { createTabViews } from "../tab-views.ts";
import { revealWindow } from "../windows.ts";

/** Notifications from Google apps' pages, each a click away from its tab. */
export const wireGoogleAppNotifications = ({
  ipc,
  senders,
  apps,
  isMacOS,
  background,
  settings,
  profiles,
  views,
  shell,
  showOwnWindow,
  closeInbox,
  notifier,
  log,
}: {
  ipc: Pick<Ipc, "on">;
  senders: SenderRegistry;
  apps: readonly App[];
  isMacOS: boolean;
  background: boolean;
  settings: SettingsStore;
  profiles: Profiles;
  views: ReturnType<typeof createTabViews>;
  shell: ReturnType<typeof createShellWindow>;
  showOwnWindow: (key: TabKey) => void;
  closeInbox: () => void;
  notifier: SoundingNotifier;
  log: Log;
}) => {
  const show = createTabShower({
    state: profiles.get,
    inOwnWindow: (key) =>
      views.windowTabs().some((each) => tabKey(each) === tabKey(key)),
    showOwnWindow,
    selectTab: views.select,
    selectProfile: profiles.select,
    closeInbox,
    // The person asked by clicking; never under the background flag.
    revealMainWindow: () => {
      revealWindow(shell.window, background);
    },
    log,
  });

  serveGoogleAppNotifications({
    ipc,
    senders,
    apps,
    notifier,
    setting: settings.get,
    state: profiles.get,
    hasSubtitle: isMacOS,
    doNotDisturb: () => profiles.get().doNotDisturb,
    now: () => new Date(),
    show: (key) => {
      void show(key);
    },
    log,
  });
};
