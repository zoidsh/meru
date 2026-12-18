import type { App } from "#core/apps.ts";
import { findApp } from "#core/apps.ts";
import { chooseBookmark } from "#core/bookmarks.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import { openableApps, splittableApps } from "#core/open-app.ts";
import type { PaneDirection } from "#core/pane-tree.ts";
import { splitFits, splitTarget } from "#core/split.ts";
import { appHome, knownTabs, selectedProfile } from "#core/state.ts";
import type { Profile, State } from "#core/state.ts";
import type { OpenedTab, OpenHow, TabKey } from "#core/tabs.ts";
import { createRepeatOpenGuard, titlebarApps } from "#core/titlebar-apps.ts";
import type { TitlebarAppId } from "#core/titlebar-apps.ts";
import type { Size } from "#core/window-bounds.ts";
import type { SystemBrowser } from "#platform/system-browser.ts";

import type { Overlays } from "./overlay.ts";

export interface OpenAppDeps {
  /** The registry, or the suite's stand-ins for it. */
  apps: readonly App[];
  /**
   * Whether a new tab of the app opens in Meru now, as Tabs & Google Apps
   * says for the profile.
   */
  opensInMeru: (app: App, profileId: string) => boolean;
  /** Where a pick that does not open in Meru goes, asking first where it should. */
  systemBrowser: SystemBrowser;
  state: () => State;
  overlays: Pick<Overlays, "open" | "close" | "current">;
  /**
   * Opens `url` as a tab of `app` in the profile, selected unless `how` asks
   * for the background or a window, with `split` in a new pane that way of
   * the focused one; the tab it opened, or nothing.
   */
  openTab: (
    profileId: string,
    app: App,
    url: string,
    after?: string,
    split?: PaneDirection,
    how?: OpenHow
  ) => Promise<OpenedTab | undefined>;
  /**
   * Sends `url` to the profile's links tab for `app`, which loads and shows
   * it; whether the profile has one.
   */
  takeLink: (profileId: string, app: App, url: string) => boolean;
  /** Puts a tab the profile has in a new pane that way of the focused one. */
  splitTab: (key: TabKey, direction: PaneDirection) => Promise<unknown>;
  /** Selects the tab in the main window, waking it if it sleeps. */
  selectTab: (key: TabKey) => Promise<unknown>;
  /** Brings the tab's own window forward, its page focused. */
  showOwnWindow: (key: TabKey) => void;
  removeBookmark: (profileId: string, id: string) => Promise<unknown>;
  /**
   * The URL the tab's page shows now, where it has a live one: the saved
   * URL is written at most once a second, so it can lag behind.
   */
  pageUrl: (key: TabKey) => string | undefined;
  /** The page area's size now, which a split must leave room in. */
  pageSize: () => Size;
  /** A clock in milliseconds that never steps back. */
  clock: () => number;
  log: Log;
}

/**
 * New tab, the launcher over the selected profile: it lists the apps that
 * profile can open and its bookmarks. Choosing an app closes it and opens
 * the app's home as a new tab, selected, as a link to it would; focus
 * follows the new tab. Choosing a bookmark selects the profile's tab at its
 * page, waking it or bringing its own window forward, or sends it to its
 * app's links tab, or opens it as a new tab. As Open in split, from Split right or Split down, the pick goes in a
 * new pane beside or below the focused one, a single-instance app's tab as
 * it is, and a bookmark always as a new tab. A pick that would open a new
 * tab of an app Tabs & Google Apps sends to the default browser, for the
 * profile it opens in, goes there instead.
 */
export const createOpenApp = ({
  apps,
  opensInMeru,
  systemBrowser,
  state,
  overlays,
  openTab,
  takeLink,
  splitTab,
  selectTab,
  showOwnWindow,
  removeBookmark,
  pageUrl,
  pageSize,
  clock,
  log,
}: OpenAppDeps) => {
  // Main, not each button, since the title bar, the sidebar's launcher and
  // every shell document reach an app button's open through here alone.
  const opensAgain = createRepeatOpenGuard(clock);

  const current = () => {
    const open = overlays.current();

    return open?.kind === "open-app" ? open : undefined;
  };

  const openInSystemBrowser = async (url: string, how: OpenHow) => {
    try {
      // A background open leaves the browser behind too, where macOS can.
      await systemBrowser.open(url, { activate: how !== "background" });
    } catch (error) {
      log("system-browser-open-failed", { code: scrub.code(error) });
    }
  };

  /**
   * Sends `url` to the default browser if a new tab of `app` may not open in
   * Meru for the profile.
   */
  const leaves = (
    profileId: string,
    app: App,
    url: string,
    how: OpenHow = "foreground"
  ) => {
    if (opensInMeru(app, profileId)) {
      return false;
    }

    void openInSystemBrowser(url, how);

    return true;
  };

  /**
   * Opens the app's home for the profile as `how` asks, always as a new tab
   * unless the app is single-instance, or in the default browser where the
   * profile sends the app there. Whether a tab starts in a window of its
   * own is `openTab`'s to decide. The tab it opened; nothing for the
   * browser.
   */
  const openHome = (profileId: string, app: App, how: OpenHow) => {
    const home = appHome(state(), profileId, app);

    return leaves(profileId, app, home, how)
      ? Promise.resolve(undefined)
      : openTab(profileId, app, home, undefined, undefined, how);
  };

  const fits = (profile: Profile, direction: PaneDirection) => {
    const size = pageSize();

    if (splitFits(profile, direction, size)) {
      return true;
    }

    log("split-refused", {
      direction,
      reason: "no-room",
      width: size.width,
      height: size.height,
    });
    overlays.open({ kind: "toast", message: "no-room" });

    return false;
  };

  const chooseForSplit = async (
    profile: Profile,
    app: App,
    direction: PaneDirection
  ) => {
    overlays.close();

    const existing = app.singleInstance
      ? knownTabs(profile).find((tab) => tab.app === app.id)
      : undefined;
    const home = appHome(state(), profile.id, app);

    if (
      (!existing && leaves(profile.id, app, home)) ||
      !fits(profile, direction)
    ) {
      return;
    }

    await (existing
      ? splitTab({ profileId: profile.id, tabId: existing.id }, direction)
      : openTab(profile.id, app, home, undefined, direction));
  };

  return {
    isOpen: () => current() !== undefined,
    openHome,
    /** Opens it over the selected profile, replacing any other, or closes it. */
    setOpen: (open: boolean) => {
      if (open) {
        overlays.open({
          kind: "open-app",
          profileId: state().selectedProfileId,
        });
      } else if (current()) {
        overlays.close();
      }
    },
    /**
     * Opens the chosen-apps launcher over the selected profile with its
     * Google app buttons' apps as they are now, replacing any other, or
     * closes it; with none to list, on the free version too, it stays shut.
     */
    toggleTitlebarApps: () => {
      if (overlays.current()?.kind === "titlebar-apps") {
        overlays.close();

        return;
      }

      const now = state();
      const listed = titlebarApps(now, now.selectedProfileId);

      if (listed.length === 0) {
        log("titlebar-apps-refused", { reason: "none-shown" });

        return;
      }

      overlays.open({
        kind: "titlebar-apps",
        profileId: now.selectedProfileId,
        apps: listed,
      });
    },
    /**
     * Opens Open in split over the selected profile, unless it has no pane
     * to split beside, or the toast saying there is no room.
     */
    openSplit: (direction: PaneDirection) => {
      // Split view is Pro: the one place its gate goes.
      const profile = selectedProfile(state());

      if (splitTarget(profile) === undefined) {
        log("split-refused", { reason: "no-tab-selected" });

        return;
      }

      if (fits(profile, direction)) {
        overlays.open({
          kind: "open-app",
          profileId: profile.id,
          split: direction,
        });
      }
    },
    /**
     * Opens the app, only one the open overlay lists, so a shell cannot
     * name another or another profile.
     */
    choose: async (appId: string) => {
      const open = current();
      const profile =
        open && state().profiles.find(({ id }) => id === open.profileId);
      const listed =
        profile &&
        (open.split
          ? splittableApps(apps, profile)
          : openableApps(apps, profile));
      const app = listed?.find(({ id }) => id === appId);

      if (!open || !profile || !app) {
        log("open-app-refused", { app: scrub.token(appId) });

        return;
      }

      if (open.split) {
        await chooseForSplit(profile, app, open.split);

        return;
      }

      overlays.close();
      await openHome(open.profileId, app, "foreground");
    },
    /**
     * Opens the app's home for the selected profile as `how` asks, only an
     * app among that profile's Google app buttons now, so a shell cannot
     * name another; with none shown on the free version, none. A pick from
     * the chosen-apps launcher closes it first, as New tab's does. The tab it
     * opened, so its caller can tell one in the main window; nothing when
     * refused, taken for a repeat of the last activation of the same app, or
     * sent to the browser.
     */
    openListed: (
      appId: string,
      how: OpenHow
    ): Promise<OpenedTab | undefined> => {
      if (overlays.current()?.kind === "titlebar-apps") {
        overlays.close();
      }

      const now = state();
      const app = titlebarApps(now, now.selectedProfileId).includes(
        appId as TitlebarAppId
      )
        ? findApp(apps, appId)
        : undefined;

      if (!app) {
        log("titlebar-app-refused", { app: scrub.token(appId) });

        return Promise.resolve(undefined);
      }

      if (!opensAgain(app.id)) {
        log("titlebar-app-repeat-ignored", { app: scrub.token(app.id) });

        return Promise.resolve(undefined);
      }

      return openHome(now.selectedProfileId, app, how);
    },
    /** Opens a bookmark the open launcher lists, and closes it. */
    chooseBookmark: async (id: string) => {
      const open = current();
      const profile =
        open &&
        state().profiles.find(
          ({ id: candidate }) => candidate === open.profileId
        );
      const choice =
        profile && chooseBookmark(state(), profile.id, id, pageUrl);
      const app = choice && findApp(apps, choice.bookmark.app);

      if (!open || !profile || !choice || !app) {
        log("bookmark-open-refused", { reason: "not-listed" });

        return;
      }

      overlays.close();

      if (
        (open.split !== undefined || choice.kind !== "select") &&
        leaves(profile.id, app, choice.bookmark.url)
      ) {
        return;
      }

      if (open.split) {
        if (fits(profile, open.split)) {
          await openTab(
            profile.id,
            app,
            choice.bookmark.url,
            undefined,
            open.split
          );
        }
      } else if (choice.kind === "select") {
        if (choice.ownWindow) {
          showOwnWindow(choice.key);
        } else {
          await selectTab(choice.key);
        }
      } else if (!takeLink(profile.id, app, choice.bookmark.url)) {
        await openTab(profile.id, app, choice.bookmark.url);
      }
    },
    /** Removes a bookmark the open launcher lists, which stays open. */
    removeBookmark: async (id: string) => {
      const open = current();

      if (!open) {
        log("bookmark-remove-refused", { reason: "no-launcher" });

        return;
      }

      await removeBookmark(open.profileId, id);
    },
  };
};

export type OpenApp = ReturnType<typeof createOpenApp>;
