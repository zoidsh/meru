import { findApp, opensInMeru } from "#core/apps.ts";
import type { App, AppOpening } from "#core/apps.ts";
import {
  closedTab,
  openableClosed,
  recordClosed,
  reopensIn,
} from "#core/closed-tabs.ts";
import type { ClosedTab, RemovedTab } from "#core/closed-tabs.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import { newTabId } from "#core/tabs.ts";
import type { TabKey } from "#core/tabs.ts";

import type { Profiles } from "./profiles.ts";
import { isWhereTabIs } from "./tab-views.ts";
import type { createTabViews } from "./tab-views.ts";

type TabViews = ReturnType<typeof createTabViews>;

export interface ClosedTabsDeps {
  profiles: Pick<Profiles, "get" | "onClosed" | "onRemoved" | "reopen">;
  views: Pick<TabViews, "page" | "status" | "pendingUrl" | "open" | "reopen">;
  /** The registry, or the suite's stand-ins for it. */
  apps: readonly App[];
  /**
   * Whether this run may open tabs of Google apps now, the entitlement's
   * `can("workspaceApps")`; without it nothing reopens and nothing is
   * dropped, so a license regained finds every entry.
   */
  canUseApps: () => boolean;
  /** Tabs & Google Apps' settings as they are now for the profile. */
  appOpening: (profileId: string) => AppOpening;
  newId: () => string;
  /**
   * Closes the unified inbox, New tab, the chosen-apps launcher, Saved
   * searches or Downloads, whichever is open.
   */
  closeCovering: () => void;
  /** Brings the main window forward, as a notification's click does. */
  revealMain: () => void;
  /** Brings forward the window that shows the profile's Gmail. */
  revealGmail: (profileId: string) => void;
  log: Log;
}

/**
 * Each profile's recently closed tabs, held in memory alone so a quit
 * forgets them, and Reopen Closed Tab, which brings the newest that can
 * open back into the main window. A profile's list goes with the profile.
 */
export const createClosedTabs = ({
  profiles,
  views,
  apps,
  canUseApps,
  appOpening,
  newId,
  closeCovering,
  revealMain,
  revealGmail,
  log,
}: ClosedTabsDeps) => {
  const lists = new Map<string, readonly ClosedTab[]>();
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const set = (profileId: string, list: readonly ClosedTab[]) => {
    if (list.length === 0) {
      lists.delete(profileId);
    } else {
      lists.set(profileId, list);
    }
  };

  /** Whether a tab of the app can open in Meru for the profile now. */
  const canOpen = (profileId: string) => (appId: string) => {
    const app = findApp(apps, appId);

    return app !== undefined && opensInMeru(app, appOpening(profileId));
  };

  /**
   * Where the closed tab's page was: what it shows, unless that is an error
   * or crashed page; else where its next load would have gone; else where
   * state last had it.
   */
  const urlOf = (profileId: string, { tab }: RemovedTab) => {
    const key: TabKey = { profileId, tabId: tab.id };
    const shown = views.page(key)?.url;

    if (shown) {
      return isWhereTabIs(views.status(key)) ? shown : tab.url;
    }

    return views.pendingUrl(key) ?? tab.url;
  };

  /**
   * The profile's list with the newest entries that cannot open dropped;
   * none, the list kept, while the run may open no Google app.
   */
  const openable = (profileId: string) => {
    const list = lists.get(profileId) ?? [];

    if (!canUseApps()) {
      return [];
    }

    const kept = openableClosed(list, canOpen(profileId));

    if (kept !== list) {
      set(profileId, kept);
    }

    return kept;
  };

  profiles.onClosed((profileId, removed) => {
    set(
      profileId,
      recordClosed(
        lists.get(profileId) ?? [],
        removed.map((each) => closedTab(each, urlOf(profileId, each)))
      )
    );
  });
  profiles.onRemoved((profileId) => {
    if (lists.delete(profileId)) {
      notify();
    }
  });

  return {
    /** Whether the profile has a closed tab that can open now. */
    canReopen: (profileId: string) => openable(profileId).length > 0,
    /**
     * Brings back the profile's newest closed tab that can open, at its
     * place, selected, its page loading where it was; Gmail's, while the
     * profile has a Gmail tab, sends that tab there instead.
     */
    reopen: async (profileId: string) => {
      const list = openable(profileId);
      const entry = list.at(-1);
      const app = entry && findApp(apps, entry.app);
      const profile = profiles
        .get()
        .profiles.find((candidate) => candidate.id === profileId);

      if (!entry || !app || !profile) {
        log("reopen-refused", { reason: "nothing-closed" });

        return;
      }

      set(profileId, list.slice(0, -1));
      notify();
      closeCovering();

      if (reopensIn(profile, app) !== undefined) {
        await views.open(profileId, app, entry.url);
        revealGmail(profileId);

        return;
      }

      const tabId = newTabId(app, newId);

      await views.reopen({ profileId, tabId }, entry.url, () =>
        profiles.reopen(profileId, entry, tabId)
      );
      log("tab-reopened", { tab: scrub.tab({ profileId, tabId }) });
      revealMain();
    },
    /** Forgets the profile's closed tabs, as deleting its browsing data does. */
    forget: (profileId: string) => {
      if (lists.delete(profileId)) {
        notify();
      }
    },
    /**
     * Told when a reopen, a removed profile or a forget changes a list; not
     * as a close records, since the profiles' own change follows it, nor as
     * an evaluation drops what cannot open.
     */
    onChange: (listener: () => void) => {
      listeners.add(listener);
    },
  };
};

export type ClosedTabs = ReturnType<typeof createClosedTabs>;
