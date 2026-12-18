import type { App, AppOpening } from "#core/apps.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import type { OpenHow, TabKey } from "#core/tabs.ts";
import {
  BLANK_WINDOW_LIMIT_MS,
  allowsChildNavigation,
  linkRequest,
  routeWindowOpen,
} from "#core/window-open.ts";
import type {
  LinkRequest,
  WindowOpenAsk,
  WindowOpenRoute,
} from "#core/window-open.ts";
import type { WindowOpenAnswer } from "#platform/content-view.ts";
import type { SystemBrowser } from "#platform/system-browser.ts";

/** How long after a page's request to add an account another is dropped. */
const ADD_PROFILE_PAUSE_MS = 1000;

/**
 * Where a window a tab's page opens goes, and where a link a child window
 * follows out of its app goes instead: the system browser, a tab of the
 * profile, a new profile for another account, a download, or nowhere.
 */
export const createWindowOpenRouting = ({
  apps,
  appOpening,
  signInOrigins,
  systemBrowser,
  openerApp,
  openAsTab,
  takeLink,
  addProfile,
  storeMailbox,
  log,
}: {
  /** The apps a link may open a tab of, as they are now. */
  apps: () => readonly App[];
  /** Tabs & Google Apps' settings as they are now, for the profile. */
  appOpening: (profileId: string) => AppOpening;
  signInOrigins: readonly string[];
  systemBrowser: SystemBrowser;
  /** The app of the tab whose page asks, or "" once it is gone. */
  openerApp: (key: TabKey) => string;
  /** Opens `url` as a tab of `app`, from the page of the tab `from`. */
  openAsTab: (
    from: TabKey,
    app: App,
    url: string,
    how: OpenHow
  ) => Promise<void>;
  /**
   * Sends `url` to the profile's links tab for `app`; whether it has one,
   * which then takes it.
   */
  takeLink: (profileId: string, app: App, url: string) => boolean;
  addProfile: () => Promise<unknown>;
  /** Keeps the mailbox the profile's Gmail tab switched to, `undefined` for the owner's. */
  storeMailbox: (
    profileId: string,
    delegatedAccountId: string | undefined
  ) => Promise<unknown>;
  log: Log;
}) => {
  const openInSystemBrowser = async (url: string) => {
    try {
      await systemBrowser.open(url);
    } catch (error) {
      log("system-browser-open-failed", { code: scrub.code(error) });
    }
  };

  const keepMailbox = async (
    profileId: string,
    delegatedAccountId: string | undefined
  ) => {
    try {
      await storeMailbox(profileId, delegatedAccountId);
    } catch (error) {
      log("mailbox-store-failed", { error: scrub.error(error) });
    }
  };

  /** A page can ask for many at once and needs no click to ask. */
  let addingProfile = false;

  const addProfileFromPage = async () => {
    if (addingProfile) {
      log("add-account-dropped", { reason: "repeated" });

      return;
    }

    addingProfile = true;

    try {
      await addProfile();
    } catch (error) {
      log("add-account-failed", { error: scrub.error(error) });
    } finally {
      setTimeout(() => {
        addingProfile = false;
      }, ADD_PROFILE_PAUSE_MS);
    }
  };

  const follow = (
    route: WindowOpenRoute,
    url: string,
    from: TabKey,
    request: LinkRequest = "plain"
  ) => {
    switch (route.kind) {
      case "system-browser": {
        openInSystemBrowser(route.url);
        break;
      }
      // A middle, Cmd/Ctrl or Shift click opens as asked, never in the
      // links tab.
      case "tab": {
        if (request !== "plain" || !takeLink(from.profileId, route.app, url)) {
          openAsTab(
            from,
            route.app,
            url,
            request === "plain" ? "foreground" : request
          );
        }

        break;
      }
      case "mailbox": {
        keepMailbox(from.profileId, route.delegatedAccountId);
        openAsTab(from, route.app, url, "foreground");
        break;
      }
      case "add-profile": {
        addProfileFromPage();
        break;
      }
      case "deny": {
        log("window-open-refused", { url: scrub.host(url) });
        break;
      }
      default: {
        break;
      }
    }
  };

  const opening = (tabKeyed: TabKey) => ({
    signInOrigins,
    apps: apps(),
    openerApp: openerApp(tabKeyed),
    opening: appOpening(tabKeyed.profileId),
  });

  /** Follows the route of a window asked for at `url` and answers the page. */
  const answer = (
    tabKeyed: TabKey,
    url: string,
    request: LinkRequest
  ): WindowOpenAnswer => {
    const route = routeWindowOpen(url, opening(tabKeyed), request);

    if (route.kind === "blank") {
      return {
        hold: (close) => {
          // A page can write into one, which Meru never shows; logged to see
          // whether any does.
          const unused = setTimeout(() => {
            if (close()) {
              log("blank-window-unused");
            }
          }, BLANK_WINDOW_LIMIT_MS);

          return (navigated) => {
            clearTimeout(unused);

            const decided = answer(tabKeyed, navigated, request);

            return typeof decided === "string" ? decided : "deny";
          };
        },
      };
    }

    follow(route, url, tabKeyed, request);

    if (route.kind === "child-window") {
      return "allow";
    }

    return route.kind === "download" ? "download" : "deny";
  };

  return {
    onWindowOpen: (
      tabKeyed: TabKey,
      url: string,
      asked?: WindowOpenAsk
    ): WindowOpenAnswer => {
      const request = asked ? linkRequest(asked) : "plain";

      // Read on each platform's CI, where Chromium's dispositions can differ.
      if (asked) {
        log("window-open-asked", {
          disposition: asked.disposition,
          features: asked.features === "" ? "none" : "some",
          request,
        });
      }

      return answer(tabKeyed, url, request);
    },
    onChildNavigation: (tabKeyed: TabKey, url: string) => {
      if (allowsChildNavigation(url, opening(tabKeyed))) {
        return "allow";
      }

      const route = routeWindowOpen(url, opening(tabKeyed));

      log("window-open-kept", { url: scrub.host(url) });

      if (
        route.kind !== "child-window" &&
        route.kind !== "download" &&
        route.kind !== "deny"
      ) {
        follow(route, url, tabKeyed);
      }

      return "deny";
    },
    /** Opens `url` in the default browser as a link, whatever its route. */
    openLink: (url: string) => {
      void openInSystemBrowser(url);
    },
  };
};
