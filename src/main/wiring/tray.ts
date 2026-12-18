import type { Log } from "#core/log.ts";
import type { Platform } from "#core/platform.ts";
import { isDisabled } from "#core/state.ts";
import type { createAppLifecycle } from "#platform/app.ts";
import type { createTheme } from "#platform/theme.ts";

import type { createApplicationMenu } from "../application-menu.ts";
import { createUnreadBadge } from "../badge.ts";
import type { createDoNotDisturb } from "../do-not-disturb.ts";
import { createDockIcon } from "../dock.ts";
import type { Entitlement } from "../entitlement.ts";
import type { Language } from "../language.ts";
import type { MailPoller } from "../mail.ts";
import type { Profiles } from "../profiles.ts";
import type { SettingsStore } from "../settings.ts";
import { hideOnClose } from "../shell-window.ts";
import type { createShellWindow } from "../shell-window.ts";
import type { createShowGmail } from "../show-gmail.ts";
import { createTray } from "../tray.ts";
import type { UnreadCounts } from "../unread-count.ts";
import { revealWindow } from "../windows.ts";
import {
  systemAppActivity,
  systemBadge,
  systemDock,
  systemTrays,
} from "./test-build.ts";

/**
 * The tray, the Dock icon on macOS, and the Dock's or taskbar's unread badge,
 * the tray and badge following the count, and what brings the window back or
 * quits.
 */
export const wireTray = ({
  platform,
  language,
  isMacOS,
  background,
  lifecycle,
  settings,
  theme,
  profiles,
  mail,
  unreadCounts,
  shell,
  showGmail,
  revealGmail,
  doNotDisturb,
  menu,
  entitlement,
  log,
}: {
  platform: Platform;
  /** The tray's menu is labelled again in each language chosen. */
  language: Pick<Language, "current" | "onChange">;
  isMacOS: boolean;
  background: boolean;
  lifecycle: ReturnType<typeof createAppLifecycle>;
  settings: SettingsStore;
  theme: ReturnType<typeof createTheme>;
  profiles: Profiles;
  /** A sign-in coming or going marks the badge or takes the mark off. */
  mail: Pick<MailPoller, "onChange">;
  /** Each profile's count as shown, which the tray and the badge show. */
  unreadCounts: UnreadCounts;
  shell: ReturnType<typeof createShellWindow>;
  showGmail: ReturnType<typeof createShowGmail>;
  revealGmail: (profileId: string) => void;
  doNotDisturb: ReturnType<typeof createDoNotDisturb>;
  /** Offers and runs the tray's Do Not Disturb as the application menu does. */
  menu: Pick<
    ReturnType<typeof createApplicationMenu>,
    "offered" | "runCommand"
  >;
  /** Pro coming or going changes Do Not Disturb's item, which Linux's menu holds set ahead. */
  entitlement: Pick<Entitlement, "onChange">;
  log: Log;
}) => {
  const reveal = () => {
    revealWindow(shell.window, background);
  };
  const unread = (profileId: string) =>
    unreadCounts.mail(profileId).unreadCount;
  const tray = createTray({
    trays: systemTrays(),
    platform,
    productName: lifecycle.name,
    setting: settings.get,
    isDark: theme.systemIsDark,
    locale: language.current,
    state: profiles.get,
    unread,
    window: shell.window,
    activity: systemAppActivity(),
    reveal: (profileId) => {
      if (profileId === undefined) {
        reveal();
      } else {
        revealGmail(profileId);
      }
    },
    jumpTo: showGmail.jumpTo,
    doNotDisturb: () => menu.offered("doNotDisturb.toggle"),
    toggleDoNotDisturb: () => {
      menu.runCommand("doNotDisturb.toggle");
    },
    quit: lifecycle.quit,
    log,
  });
  const badge = createUnreadBadge({
    badge: systemBadge(shell.window),
    platform,
    profiles: () => profiles.get().profiles.map((profile) => profile.id),
    unread,
    counted: (profileId) => settings.get("unreadBadge", profileId),
    enabled: (profileId) => {
      const state = profiles.get();
      const profile = state.profiles.find(({ id }) => id === profileId);

      return profile !== undefined && !isDisabled(state, profile);
    },
    signedOut: (profileId) =>
      unreadCounts.mail(profileId).status === "signedOut",
  });
  if (isMacOS) {
    createDockIcon({
      dock: systemDock(),
      settings,
      onShown: badge.redraw,
      log,
    });
  }

  const showUnread = () => {
    tray.update();
    badge.update();
  };

  // Told of a change of the feed's count, the page's or the preference.
  unreadCounts.onChange(showUnread);
  mail.onChange(badge.update);
  profiles.onChange(showUnread);
  settings.onChange("unreadBadge", badge.update);
  settings.onChange("trayIconColor", tray.update);
  settings.onChange("trayUnreadCount", tray.update);
  settings.onChange("tray", () => {
    tray.update();

    // Off, the tray can no longer bring a hidden window back on Windows and
    // Linux.
    if (!tray.isShown() && !isMacOS && !shell.window.isVisible()) {
      reveal();
    }
  });
  theme.onChange(tray.update);
  language.onChange(tray.update);
  entitlement.onChange(tray.update);
  // Linux's menu is set on the icon before it opens, so its Show or Hide is
  // set again as the window shows or hides. Elsewhere the menu and the click
  // read the window and, on macOS, whether Meru is in front as they happen,
  // since there Electron's `show` and `hide` follow the window's occlusion
  // and are only a cue to redraw.
  shell.window.on("show", tray.update);
  shell.window.on("hide", tray.update);
  shell.window.on("minimize", tray.update);
  shell.window.on("restore", tray.update);
  showUnread();

  const closing = hideOnClose({
    window: shell.window,
    platform,
    trayShown: tray.isShown,
    quit: lifecycle.quit,
  });

  lifecycle.onBeforeQuit(() => {
    closing.markQuitting();
    doNotDisturb.dispose();
    badge.close();
    tray.close();
  });

  lifecycle.onActivate(reveal);
  lifecycle.onSecondInstance(reveal);

  lifecycle.onWindowAllClosed(() => {
    lifecycle.quit();
  });
};
