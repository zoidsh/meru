import type { App, AppOpening } from "#core/apps.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import { enabledProfiles, inOwnWindow } from "#core/state.ts";
import { findTab } from "#core/tabs.ts";
import type { TabKey } from "#core/tabs.ts";
import { routeWindowOpen } from "#core/window-open.ts";
import type { SystemBrowser } from "#platform/system-browser.ts";

import type { Inbox } from "../inbox.ts";
import { FETCH_TIMEOUT } from "../mail.ts";
import type { MailPoller } from "../mail.ts";
import { createMeruLinks } from "../meru-links.ts";
import type { Overlays } from "../overlay.ts";
import type { Profiles } from "../profiles.ts";
import type { createShellWindow } from "../shell-window.ts";
import type { createTabViews } from "../tab-views.ts";
import { revealWindow } from "../windows.ts";

/**
 * What a `meru://` or web link from outside does: a message shown as a
 * notification's click shows it, or a Google URL opened in a tab as a link
 * of a page of no app opens, its window brought forward.
 */
export const wireMeruLinks = ({
  background,
  shell,
  profiles,
  mail,
  views,
  inbox,
  overlays,
  apps,
  signInOrigins,
  appOpening,
  systemBrowser,
  navigateGmail,
  showOwnWindow,
  log,
}: {
  background: boolean;
  shell: ReturnType<typeof createShellWindow>;
  profiles: Pick<Profiles, "get" | "select">;
  mail: Pick<MailPoller, "address" | "mail" | "onChange">;
  views: Pick<ReturnType<typeof createTabViews>, "open">;
  inbox: Pick<Inbox, "setOpen">;
  overlays: Pick<Overlays, "open">;
  /** The apps a link may open a tab of, as they are now. */
  apps: () => readonly App[];
  signInOrigins: readonly string[];
  appOpening: (profileId: string) => AppOpening;
  /** The default browser, which holds a link while Meru is it. */
  systemBrowser: SystemBrowser;
  navigateGmail: (profileId: string, hash: string) => Promise<unknown>;
  showOwnWindow: (key: TabKey) => void;
  log: Log;
}) => {
  const waiting = new Set<() => void>();
  const unread = () =>
    enabledProfiles(profiles.get()).some(
      (profile) => mail.mail(profile.id).status === "unknown"
    );

  mail.onChange(() => {
    if (!unread()) {
      for (const done of waiting) {
        done();
      }

      waiting.clear();
    }
  });

  const addressesRead = () => {
    if (!unread()) {
      return Promise.resolve();
    }

    const { promise, resolve } = Promise.withResolvers<undefined>();
    const done = () => {
      clearTimeout(timer);
      waiting.delete(done);
      resolve(undefined);
    };
    const timer = setTimeout(done, FETCH_TIMEOUT);

    waiting.add(done);

    return promise;
  };

  const openTab = async (profileId: string, app: App, url: string) => {
    await views.open(profileId, app, url);

    try {
      await profiles.select(profileId);
    } catch (error) {
      log("profile-select-failed", {
        from: "meru-link",
        error: scrub.error(error),
      });

      return;
    }

    inbox.setOpen(false);

    const current = profiles.get();
    const tabId = current.profiles.find(
      (profile) => profile.id === profileId
    )?.selectedTabId;
    const key = tabId === undefined ? undefined : { profileId, tabId };
    const tab = key && findTab(current, key);

    if (key && tab && inOwnWindow(tab)) {
      showOwnWindow(key);
    } else {
      revealWindow(shell.window, background);
    }
  };

  return createMeruLinks({
    state: profiles.get,
    addressOf: mail.address,
    addressesRead,
    showInGmail: navigateGmail,
    route: (profileId, url) =>
      routeWindowOpen(url, {
        signInOrigins,
        apps: apps(),
        openerApp: "",
        opening: appOpening(profileId),
      }),
    openTab,
    openInBrowser: async (url) => {
      try {
        await systemBrowser.open(url);
      } catch (error) {
        log("system-browser-open-failed", { code: scrub.code(error) });
      }
    },
    unknownAccount: () => {
      revealWindow(shell.window, background);
      overlays.open({ kind: "toast", message: "link-account-missing" });
    },
    log,
  });
};
