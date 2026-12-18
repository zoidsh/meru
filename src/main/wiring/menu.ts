import type { App } from "#core/apps.ts";
import type { Log } from "#core/log.ts";
import { coversPage } from "#core/overlay.ts";
import type { Platform } from "#core/platform.ts";
import { inOwnWindow } from "#core/state.ts";
import { findTab, tabKey } from "#core/tabs.ts";
import type { TabKey } from "#core/tabs.ts";
import { i18n } from "#i18n/index.ts";
import type { createAppLifecycle } from "#platform/app.ts";
import { setApplicationMenu } from "#platform/menu.ts";
import { zoomPages } from "#platform/zoom.ts";

import { createApplicationMenu } from "../application-menu.ts";
import type { Bookmarks } from "../bookmarks.ts";
import type { ClosedTabs } from "../closed-tabs.ts";
import { currentSearch, NO_PAGE } from "../commands.ts";
import type { CommandActions } from "../commands.ts";
import type { createDoNotDisturb } from "../do-not-disturb.ts";
import type { Downloads } from "../downloads.ts";
import type { Entitlement } from "../entitlement.ts";
import type { Find } from "../find.ts";
import type { Focus } from "../focus.ts";
import type { createGmailNavigation } from "../gmail-navigation.ts";
import type { Inbox } from "../inbox.ts";
import type { KeymapService } from "../keymap.ts";
import type { Language } from "../language.ts";
import type { OpenApp } from "../open-app.ts";
import type { Overlays } from "../overlay.ts";
import type { Profiles } from "../profiles.ts";
import { createSavedSearchesOverlay } from "../saved-searches-overlay.ts";
import type { SenderRegistry } from "../senders.ts";
import type { SettingsPages } from "../settings-pages.ts";
import type { SettingsStore } from "../settings.ts";
import type { createShellWindow } from "../shell-window.ts";
import type { Sidebar } from "../sidebar.ts";
import type { createTabViews } from "../tab-views.ts";
import { revealWindow } from "../windows.ts";
import {
  createApplyZoom,
  createZoom,
  createZoomFocus,
  zoomTarget,
} from "../zoom.ts";

/** The role's own key on Windows and Linux, Ctrl+Shift+I, is the unified inbox's. */
const devToolsAccelerator = (platform: Platform) =>
  platform === "darwin" ? "Alt+Command+I" : "F12";

/**
 * The application menu, whose commands act on the main window or on the tab
 * whose own window has focus, the moves between windows they share with the
 * tab's menu, and Saved searches, which its command opens.
 */
export const wireMenu = ({
  platform,
  language,
  background,
  lifecycle,
  shell,
  apps,
  senders,
  profiles,
  views,
  overlays,
  focus,
  find,
  sidebar,
  inbox,
  downloads,
  doNotDisturb,
  openApp,
  bookmarks,
  navigateGmail,
  gmailReady,
  showOwnWindow,
  openSettings,
  settingsFocused,
  onSettingsFocusChange,
  settingsPages,
  entitlement,
  canUpdate,
  checkForUpdates,
  openInBrowser,
  writeToSupport,
  keymap,
  closedTabs,
  settings,
  log,
}: {
  /** What Reopen Closed Tab brings back, per profile. */
  closedTabs: Pick<ClosedTabs, "canReopen" | "reopen" | "onChange">;
  /** Tabs & Google Apps' two settings, which decide what can reopen. */
  settings: Pick<SettingsStore, "onChange">;
  /** Each command's key as this run hears it, which the menu follows. */
  keymap: Pick<KeymapService, "commands" | "onChange">;
  /** Whether this build updates itself, for Check for Updates…. */
  canUpdate: () => boolean;
  /** Opens Settings on About and checks there. */
  checkForUpdates: () => void;
  /** The Help menu's links and emails to support. */
  openInBrowser: CommandActions["openInBrowser"];
  writeToSupport: CommandActions["writeToSupport"];
  /** What the commands may do, which an activation raises at once. */
  entitlement: Pick<Entitlement, "can" | "onChange">;
  platform: Platform;
  /** The menu is set again in each language chosen. */
  language: Pick<Language, "onChange">;
  background: boolean;
  lifecycle: ReturnType<typeof createAppLifecycle>;
  shell: ReturnType<typeof createShellWindow>;
  /** The registry, or the suite's stand-ins for it, which say what a window shows. */
  apps: readonly App[];
  /** What each web contents is, which says which window has the keys. */
  senders: Pick<SenderRegistry, "identify">;
  profiles: Profiles;
  views: ReturnType<typeof createTabViews>;
  overlays: Overlays;
  focus: Focus;
  find: Find;
  sidebar: Sidebar;
  inbox: Inbox;
  downloads: Downloads;
  doNotDisturb: ReturnType<typeof createDoNotDisturb>;
  openApp: OpenApp;
  bookmarks: Bookmarks;
  navigateGmail: ReturnType<typeof createGmailNavigation>;
  /** Whether a profile's Gmail page shows Gmail, which Mail > Compose waits for. */
  gmailReady: {
    isReady: (profileId: string) => boolean;
    onChange: (listener: () => void) => void;
  };
  showOwnWindow: (key: TabKey) => void;
  openSettings: () => void;
  /** Whether the Settings window has the keys. */
  settingsFocused: () => boolean;
  onSettingsFocusChange: (listener: () => void) => void;
  settingsPages: SettingsPages;
  log: Log;
}) => {
  /** The tab whose own window has focus, its page or its titlebar. */
  const focusedOwnWindow = (): TabKey | undefined => {
    const focused = focus.focused();

    return focused?.kind === "window" &&
      views.windowTabs().some((key) => tabKey(key) === tabKey(focused.key))
      ? focused.key
      : undefined;
  };

  const moveToOwnWindow = async (key: TabKey) => {
    const moved = await profiles.moveToOwnWindow(key);

    if (moved) {
      showOwnWindow(key);
    }

    return moved;
  };

  /** Puts the tab back selected, showing the main window should it be hidden. */
  const moveToMainWindow = async (key: TabKey) => {
    const moved = await profiles.moveToMainWindow(key, true);

    if (moved) {
      revealWindow(shell.window, background);
    }

    return moved;
  };

  const savedSearches = createSavedSearchesOverlay({
    state: profiles.get,
    overlays,
    log,
  });

  const zoomFocus = createZoomFocus({
    settingsFocused,
    ownWindow: focusedOwnWindow,
    identify: senders.identify,
    pages: zoomPages,
  });
  const target = (from?: number) =>
    zoomTarget(zoomFocus(from), { apps, tabTarget: views.zoomTarget });
  const zoom = createZoom({
    target,
    setZoom: profiles.setZoom,
    apply: createApplyZoom({
      views,
      identify: senders.identify,
      pages: zoomPages,
    }),
    log,
  });

  const menu = createApplicationMenu({
    platform,
    zoom: (change, from) => {
      void zoom(change, from);
    },
    appName: lifecycle.name,
    commands: keymap.commands,
    context: () => {
      const inSettings = settingsFocused();
      const ownWindow = inSettings ? undefined : focusedOwnWindow();
      const state = profiles.get();
      const base = {
        state,
        ownWindow,
        settingsFocused: inSettings,
        settingsHistory: inSettings
          ? {
              canGoBack: settingsPages.canGoBack(),
              canGoForward: settingsPages.canGoForward(),
            }
          : undefined,
        doNotDisturb: doNotDisturb.current(),
        can: entitlement.can,
        canUpdate: canUpdate(),
        inboxOpen: inbox.isOpen(),
        downloadsOpen: downloads.isOpen(),
        openAppOpen: openApp.isOpen(),
        savedSearchesOpen: savedSearches.isOpen(),
        sidebarShown: sidebar.current() !== "hidden",
        canReopen: closedTabs.canReopen(state.selectedProfileId),
        gmailReady: gmailReady.isReady(state.selectedProfileId),
      };

      return inSettings
        ? { ...base, ...NO_PAGE }
        : {
            ...base,
            navigation: views.navigation(ownWindow),
            selectedTabAsleep: ownWindow === undefined && views.frontAsleep(),
            findable:
              ownWindow === undefined
                ? views.findable() !== undefined &&
                  !coversPage(overlays.current())
                : views.ownWindowFocuser(ownWindow) !== undefined,
            canFindAgain: find.canGoOn(ownWindow),
            bookmarked: bookmarks.acting(ownWindow),
            zoomable: target() !== undefined,
            search: currentSearch(state, (key) => ({
              status: views.status(key),
              url: views.page(key)?.url,
            })),
          };
    },
    actions: {
      reloadSelectedTab: () => {
        const ownWindow = focusedOwnWindow();

        if (ownWindow) {
          void views.reload(ownWindow);
        } else {
          views.reloadFront();
        }
      },
      goBack: () => {
        if (settingsFocused()) {
          settingsPages.step(-1);
        } else {
          views.goBack(focusedOwnWindow());
        }
      },
      goForward: () => {
        if (settingsFocused()) {
          settingsPages.step(1);
        } else {
          views.goForward(focusedOwnWindow());
        }
      },
      stopLoading: () => {
        views.stopFront(focusedOwnWindow());
      },
      moveToOwnWindow,
      moveToMainWindow,
      // A pinned tab's shortcut brings its own window forward, as its click
      // does, waking it there if it sleeps.
      selectTab: async (key) => {
        const tab = findTab(profiles.get(), key);

        if (tab && inOwnWindow(tab)) {
          showOwnWindow(key);

          return;
        }

        await views.select(key);
      },
      sleepTab: views.sleep,
      closeTab: profiles.closeTab,
      reopenClosedTab: closedTabs.reopen,
      setTabPinned: profiles.setPinned,
      setTabOpenAtLaunch: profiles.setOpenAtLaunch,
      selectProfile: profiles.select,
      sleepProfile: profiles.sleep,
      switchDoNotDisturb: (choice) =>
        choice === "off"
          ? doNotDisturb.switchOff()
          : doNotDisturb.switchOn(choice),
      setInboxOpen: inbox.setOpen,
      setDownloadsOpen: downloads.setOpen,
      setOpenAppOpen: openApp.setOpen,
      setSavedSearchesOpen: savedSearches.setOpen,
      openSplit: openApp.openSplit,
      separateTab: profiles.separateTab,
      maximizePane: profiles.maximizePane,
      toggleSidebar: sidebar.toggleShown,
      navigateGmail,
      addSavedSearch: profiles.addSavedSearch,
      removeSavedSearch: profiles.removeSavedSearch,
      openFind: find.open,
      findAgain: find.again,
      toggleBookmark: bookmarks.toggle,
      openSettings,
      checkForUpdates,
      openInBrowser,
      writeToSupport,
    },
    locale: () => i18n.locale,
    setMenu: setApplicationMenu,
    ...(MERU_BUILD_MODE === "dev" && {
      developerTools: {
        role: "toggleDevTools" as const,
        accelerator: devToolsAccelerator(platform),
      },
    }),
    log,
  });

  language.onChange(menu.refresh);
  entitlement.onChange(menu.refresh);
  keymap.onChange(menu.refresh);
  profiles.onChange(menu.refresh);
  inbox.onChange(menu.refresh);
  // Opening and closing the inbox, which Back, Forward and Reload follow.
  overlays.onChange(menu.refresh);
  sidebar.onChange(menu.refresh);
  // A term remembered, which Find Next and Previous need.
  find.onChange(menu.refresh);
  // Gmail's page showing Gmail, or forgotten, which Compose waits for.
  gmailReady.onChange(menu.refresh);
  // A load starting or stopping, or the history moving, changes what Back,
  // Forward and Stop offer.
  views.onChange(menu.refresh);
  // Focus moving between the main window and a tab's own window changes
  // which commands run.
  focus.onFocused(menu.refresh);
  onSettingsFocusChange(menu.refresh);
  settingsPages.onChange(menu.refresh);
  // A window a page opened taking the keys, which zooms only while it shows
  // Gmail; its loading of another page is told through the views.
  zoomPages.onFocusChange(menu.refresh);
  // A tab reopened, a list forgotten, or an app sent to the browser, changes
  // what Reopen Closed Tab can bring back; a close refreshes through the
  // profiles' change, which follows its record.
  closedTabs.onChange(menu.refresh);
  settings.onChange("openAppsInMeru", menu.refresh);
  settings.onChange("appsInDefaultBrowser", menu.refresh);

  return { menu, savedSearches, moveToOwnWindow, moveToMainWindow, zoom };
};
