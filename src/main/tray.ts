import { t } from "@lingui/core/macro";
import { isEqual } from "es-toolkit";

import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import type { Platform } from "#core/platform.ts";
import type { SettingKey, SettingValue } from "#core/settings.ts";
import { enabledProfiles } from "#core/state.ts";
import type { State } from "#core/state.ts";
import {
  menuText,
  trayClick,
  trayEntries,
  trayImageName,
  trayMenuOpensOnClick,
  trayToggle,
} from "#core/tray.ts";
import type { TrayDoNotDisturb, TrayEntry, TrayProfile } from "#core/tray.ts";
import { totalUnread } from "#core/unread.ts";
import type { AppActivity } from "#platform/app-activity.ts";
import type { TrayFactory, TrayIcon, TrayMenuItem } from "#platform/tray.ts";
import type { AppWindow } from "#platform/window.ts";

import { unreadText } from "./badge.ts";
import { proMenuItem } from "./menu-labels.ts";
import { profileDisplayName } from "./profile-copy.ts";

export interface TrayDeps {
  trays: TrayFactory;
  platform: Platform;
  productName: string;
  /** Read at each update, so a change applies with no restart. */
  setting: <Key extends SettingKey>(key: Key) => SettingValue<Key>;
  isDark: () => boolean;
  /** The language the menu's labels read in. */
  locale: () => string;
  state: () => State;
  /** The profile's count as its feed last gave it. */
  unread: (profileId: string) => number | null;
  window: Pick<AppWindow, "isVisible" | "isMinimized" | "hide">;
  /** Read as the menu opens and at a click, so both see the same moment. */
  activity: AppActivity;
  /**
   * Shows the window, through `revealWindow`; with a profile, the one
   * that shows its Gmail, its own or the main one.
   */
  reveal: (profileId?: string) => void;
  /** Selects the profile and its Gmail tab. */
  jumpTo: (profileId: string) => Promise<void>;
  /** Do Not Disturb's toggle as the application menu offers it now. */
  doNotDisturb: () => TrayDoNotDisturb | undefined;
  /** Runs that toggle as the application menu runs it. */
  toggleDoNotDisturb: () => void;
  quit: () => void;
  log: Log;
}

const quitLabel = (platform: Platform, productName: string) => {
  switch (platform) {
    case "darwin": {
      return t({
        message: `Quit ${productName}`,
        context: "macOS",
        comment:
          "Menu bar icon's menu item that quits Meru; {productName} is Meru",
      });
    }
    case "win32": {
      return t({
        message: "Exit",
        context: "Windows",
        comment: "Tray menu item that quits Meru",
      });
    }
    default: {
      return t({
        message: "Quit",
        context: "Linux",
        comment: "Tray menu item that quits Meru",
      });
    }
  }
};

/**
 * The tray or menu bar icon: unread mail in its image or beside it, a menu to
 * jump to a profile, and a click that shows or hides the window.
 */
export const createTray = ({
  trays,
  platform,
  productName,
  setting,
  isDark,
  locale,
  state,
  unread,
  window,
  activity,
  reveal,
  jumpTo,
  doNotDisturb,
  toggleDoNotDisturb,
  quit,
  log,
}: TrayDeps) => {
  let tray: TrayIcon | undefined;
  // The menu is set again for its entries or the language they read in.
  let shown:
    | { image: string; title: string; menu?: [string, TrayEntry[]] }
    | undefined;

  const profiles = (): TrayProfile[] =>
    enabledProfiles(state()).map((profile) => ({
      id: profile.id,
      name: profileDisplayName(profile),
      unreadCount: unread(profile.id),
    }));

  const open = async (profileId?: string) => {
    if (profileId) {
      try {
        await jumpTo(profileId);
      } catch (error) {
        log("profile-select-failed", {
          from: "tray",
          error: scrub.error(error),
        });
      }
    }

    reveal(profileId);
  };

  const label = (entry: TrayEntry & { kind: "profile" }) => {
    const name = menuText(entry.name, platform);

    if (entry.unreadCount === 0) {
      return name;
    }

    const count = unreadText(entry.unreadCount);

    return t({
      message: `${name} (${count})`,
      comment:
        "A profile in the tray's menu with its unread count; {name} is the profile's name and {count} the number of unread messages",
    });
  };

  const menu = (entries: readonly TrayEntry[]): TrayMenuItem[] =>
    entries.map((entry): TrayMenuItem => {
      switch (entry.kind) {
        case "profile": {
          return {
            kind: "item",
            label: label(entry),
            click: () => {
              void open(entry.profileId);
            },
          };
        }
        case "doNotDisturb": {
          // As the application menu shows it on the free version: marked,
          // disabled and unchecked, whatever the stored state says.
          return {
            kind: "checkbox",
            label: entry.needsPro
              ? (proMenuItem(entry.title).label ?? entry.title)
              : entry.title,
            checked: !entry.needsPro && entry.checked,
            enabled: entry.available,
            click: () => {
              // Electron checks a clicked checkbox itself, so Linux's menu,
              // set ahead, is set again at the next update even should the
              // switch fail and leave the entries as they were.
              delete shown?.menu;

              toggleDoNotDisturb();
            },
          };
        }
        case "toggle": {
          return entry.hides
            ? {
                kind: "item",
                label: t({
                  message: `Hide ${productName}`,
                  comment:
                    "Tray menu item that hides Meru's window; {productName} is Meru",
                }),
                click: window.hide,
              }
            : {
                kind: "item",
                label: t({
                  message: `Show ${productName}`,
                  comment:
                    "Tray menu item that brings Meru's window back; {productName} is Meru",
                }),
                click: reveal,
              };
        }
        case "quit": {
          return {
            kind: "item",
            label: quitLabel(platform, productName),
            click: quit,
          };
        }
        default: {
          return { kind: "separator" };
        }
      }
    });

  const toggleNow = () =>
    trayToggle({
      platform,
      visible: window.isVisible(),
      minimized: window.isMinimized(),
      appActive: activity.isActive(),
    });

  const entriesNow = (listed = profiles()) =>
    trayEntries({
      profiles: listed,
      toggle: toggleNow(),
      doNotDisturb: doNotDisturb(),
    });

  const click = () => {
    const action = trayClick({
      toggle: toggleNow(),
      jumpsToUnread: setting("trayJumpsToUnread"),
      profiles: profiles(),
    });

    if (action.kind === "hide") {
      window.hide();
    } else {
      void open(action.profileId);
    }
  };

  const create = (image: string) => {
    const created = trays.create(image);

    created.setToolTip(productName);
    created.onClick(click);

    if (!trayMenuOpensOnClick(platform)) {
      // Built as it opens, so it holds the counts and labels of the moment.
      created.onRightClick(() => {
        created.popUpMenu(menu(entriesNow()));
      });
    }

    shown = { image, title: "" };

    return created;
  };

  const destroy = () => {
    tray?.destroy();
    tray = undefined;
    shown = undefined;
  };

  let closed = false;

  return {
    /** Whether the icon is there, which closing the window depends on. */
    isShown: () => tray !== undefined,
    /** Called whenever the counts, profiles, window, theme or settings change. */
    update: () => {
      if (closed || !setting("tray")) {
        destroy();

        return;
      }

      const listed = profiles();
      const total = totalUnread(listed.map((profile) => profile.unreadCount));
      const image = trayImageName({
        platform,
        hasUnread: total > 0,
        color: setting("trayIconColor"),
        isDark: isDark(),
      });
      const title =
        platform === "darwin" && setting("trayUnreadCount") && total > 0
          ? String(total)
          : "";

      tray ??= create(image);

      if (shown?.image !== image) {
        tray.setImage(image);
      }

      if (shown?.title !== title) {
        tray.setTitle(title);
      }

      const entries = trayMenuOpensOnClick(platform)
        ? entriesNow(listed)
        : undefined;

      const menuShown =
        entries && ([locale(), entries] as [string, TrayEntry[]]);

      if (menuShown && !isEqual(menuShown, shown?.menu)) {
        tray.setContextMenu(menu(entries));
      }

      shown = { image, title, ...(menuShown && { menu: menuShown }) };
    },
    /** On quit: takes the icon away for good, whatever changes after. */
    close: () => {
      closed = true;
      destroy();
    },
  };
};
