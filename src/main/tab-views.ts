import { isEqual } from "es-toolkit";

import type { KeyInput } from "#core/accelerator.ts";
import { appForUrl, childPastesAt, findApp, restoreUrl } from "#core/apps.ts";
import type { App, AppOpening } from "#core/apps.ts";
import { createClippedFrameGuard } from "#core/clipped-messages.ts";
import { landedMailbox } from "#core/delegated-mailbox.ts";
import type { FoundInPage } from "#core/find.ts";
import { contentViewBounds, viewFrame } from "#core/layout.ts";
import type { ShellFrame } from "#core/layout.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import { OWN_WINDOW_RADIUS } from "#core/own-window.ts";
import { FOCUS_RING, paneHandles, paneTabs } from "#core/pane-tree.ts";
import type { PaneDirection, PaneHandle, PaneTree } from "#core/pane-tree.ts";
import type { Platform } from "#core/platform.ts";
import {
  SIGN_IN_REDIRECT_LIMIT,
  allowsGuard,
  signInTarget,
} from "#core/sign-in-redirect.ts";
import {
  appHome,
  inOwnWindow,
  isPinned,
  hasNoPages,
  knownTabs,
  linksTab,
  profilePartition,
} from "#core/state.ts";
import type { State } from "#core/state.ts";
import type { SwipePage } from "#core/swipe-gesture.ts";
import { showsView, transition } from "#core/tab-machine.ts";
import type { TabEffect, TabEvent, TabStatus } from "#core/tab-machine.ts";
import { findTab, newTabId, tabKey } from "#core/tabs.ts";
import type { OpenedTab, OpenHow, PageUpdate, TabKey } from "#core/tabs.ts";
import { placeShown, planViews } from "#core/views.ts";
import type { ViewPlan } from "#core/views.ts";
import { containsPoint } from "#core/window-bounds.ts";
import type { Rectangle, Size } from "#core/window-bounds.ts";
import { profileZoom, windowZoom, zoomAppFor } from "#core/zoom.ts";
import type { ZoomTarget } from "#core/zoom.ts";
import type {
  ContentView,
  ContentViewEvent,
  FindOptions,
  Navigation,
} from "#platform/content-view.ts";
import type { Network } from "#platform/network.ts";
import type { SystemBrowser } from "#platform/system-browser.ts";
import type { AppWindow } from "#platform/window.ts";

import { createLaunchTurn } from "./launch-turn.ts";
import type { OwnWindowPlace, OwnWindows } from "./own-windows.ts";
import { createPageWriter } from "./page-writer.ts";
import type { SenderRegistry } from "./senders.ts";
import { createWindowOpenRouting } from "./window-open-routing.ts";
import { windowIcon } from "./windows.ts";

export interface TabViewsDeps {
  window: Pick<
    AppWindow,
    | "host"
    | "getContentAreaSize"
    | "onContentAreaResize"
    | "addContentView"
    | "isDestroyed"
  >;
  /** The tabs' own windows, which their views are put in. */
  ownWindows: Pick<OwnWindows, "open" | "close" | "onResize">;
  /** The registry, or the suite's stand-ins for it. */
  apps: readonly App[];
  /**
   * The apps a page's link may open a tab of, as they are now: `apps`, or
   * Gmail alone on the free version, whose links to another app leave
   * Meru as any other site's do.
   */
  tabApps: () => readonly App[];
  /**
   * Tabs & Google Apps' settings as they are now for the profile, which send
   * a link of its tabs to another app to the default browser.
   */
  appOpening: (profileId: string) => AppOpening;
  /** Google's sign-in, or the suite's stand-in for it. */
  signInOrigins: readonly string[];
  /** Google's marketing sites, or the suite's stand-in for them. */
  landingOrigins: readonly string[];
  background: boolean;
  /** Where a page's links leave Meru, asking first where it should. */
  systemBrowser: SystemBrowser;
  network: Pick<Network, "onOnline">;
  senders: Pick<SenderRegistry, "register">;
  /** Reads main's state as it is now. */
  state: () => State;
  /** The sidebar and the trial footer as they are now; `relayout` follows a change. */
  frame: () => ShellFrame;
  /**
   * Where the narrow sidebar's width and the icon of each window a page opens
   * come from.
   */
  platform: Platform;
  /**
   * Opens the tab as `how` asks, under `tabId` when it is a new one, after
   * the tab `after` names.
   */
  openTab: (
    profileId: string,
    app: App,
    url: string,
    tabId: string,
    after?: string,
    split?: PaneDirection,
    how?: OpenHow
  ) => Promise<OpenedTab | undefined>;
  /** Makes the tab its profile's selected one. */
  selectTab: (key: TabKey) => Promise<unknown>;
  /**
   * Shows a links tab that takes a link, as a notification's click shows a
   * tab: its own window brought forward, or the main window with the tab
   * and its profile selected and what covers the page closed.
   */
  showLinksTab: (key: TabKey) => Promise<unknown>;
  /** Closes the tab; with `record: false`, Reopen Closed Tab never hears of it. */
  closeTab: (key: TabKey, options: { record: false }) => Promise<unknown>;
  newId: () => string;
  /** Answers Google's "Add another account". */
  addProfile: () => Promise<unknown>;
  /** Keeps the mailbox a profile's Gmail tab switched to, delegated or the owner's. */
  storeMailbox: (
    profileId: string,
    delegatedAccountId: string | undefined
  ) => Promise<unknown>;
  /**
   * Runs the shortcut a key in a page is, if it is one; `from` names the
   * web contents that heard it.
   */
  handleKey: (input: KeyInput, from: number) => boolean;
  /** As `handleKey`, for a key in a window a page opened. */
  handleWindowKey: (input: KeyInput, from: number) => boolean;
  /**
   * Zooms what the web contents `from` shows, a page or a window it opened,
   * for a notch of Ctrl with the wheel over it.
   */
  onWheelZoom: (change: "in" | "out", from: number) => void;
  /** Told as a window a page opened loads a new document. */
  onWindowNavigated: () => void;
  /**
   * The preload an app's view gets, if any, and a window its page opens on
   * that app too, such as Gmail's pop-out.
   */
  preloadFor: (app: string) => string | undefined;
  /** Readies a profile's session before any page of it loads. */
  prepareSession: (partition: string) => void;
  updatePages: (updates: PageUpdate[]) => Promise<unknown>;
  /** Told when a tab's page gains keyboard focus, the front one's alone. */
  onFocus: () => void;
  /** Told when the page of a tab in its own window gains keyboard focus. */
  onOwnWindowFocus: (key: TabKey) => void;
  /** Told when a tab's page moves to its own window or back to the main one. */
  onMoved: (key: TabKey) => void;
  /**
   * Told when a page other than the front one, a pane's or a hidden tab's,
   * takes keyboard focus unasked, as on Linux and Windows one can as it
   * first loads, so focus goes back where it was rather than staying on a
   * page the selection left.
   */
  onStrayFocus: () => void;
  /**
   * Told when another tab comes to the front, the first one included, and
   * when the front tab's page is put to sleep or woken.
   */
  onFront: () => void;
  /** Told when a tab's page finishes a load or changes its title. */
  onPageChange: (key: TabKey) => void;
  /** Told when a tab's page finishes a load, with what can read it. */
  onLoaded: (key: TabKey, page: LoadedPage) => void;
  /** Told when a tab's page fails to load or its renderer goes. */
  onPageGone: (key: TabKey) => void;
  /** Told when a tab's main frame goes elsewhere, within its document or to a new one. */
  onNavigated: (key: TabKey, inPage: boolean) => void;
  /** Told of each answer a tab's page gives to a search `find` asked of it. */
  onFound: (key: TabKey, result: FoundInPage) => void;
  log: Log;
}

/** A pane on screen, placed in the page area. */
export interface ShellPane extends Rectangle {
  tabId: string;
  /** Put to sleep, so the shell draws its sleeping placeholder there. */
  asleep: boolean;
}

/** A gap between panes on screen, placed in the page area. */
export type ShellHandle = Omit<PaneHandle, "bounds"> & Rectangle;

export { LAUNCH_TURN_MS } from "./launch-turn.ts";

/** What of a tab's view a reader of its page gets. */
export type LoadedPage = Pick<ContentView, "url" | "evaluate">;

/**
 * Chromium's error page, shown once a load failed and until the next one
 * starts, and a crashed page are not where the tab is. A retry's page is,
 * and its title can come before it finishes loading.
 */
export const isWhereTabIs = (status: TabStatus) =>
  status.kind !== "crashed" && !(status.kind === "failed" && !status.retrying);

/** The statuses a load ends in, the launch turn no longer counting it as loading. */
const FIRST_LOAD_ENDED: ReadonlySet<TabStatus["kind"]> = new Set([
  "live",
  "failed",
  "crashed",
]);

interface TabView {
  key: TabKey;
  view: ContentView;
  status: TabStatus;
  retry: ReturnType<typeof setTimeout> | undefined;
  /**
   * Whether the view's first load has ended, after which Chromium slows its
   * timers while hidden. Until then its timers run faster while hidden,
   * though far slower than shown, and its page reads itself as visible. Open
   * at Launch loads every profile's but the selected one's hidden, and the
   * next profile's turn waits on them.
   */
  throttled: boolean;
  /** What the page is called now, once it has said since its document began. */
  title?: string;
}

/**
 * Keeps the window's content views matching the tabs: one for each tab once
 * it has been on screen, in its profile's session, beside the strip, with
 * only the front tab's showing, and hidden while it failed or crashed. Sleep
 * closes a tab's view until the tab is selected again or woken. Each
 * tab's status changes only through `transition`, whose effects run before
 * the status is committed.
 */
export const createTabViews = ({
  window,
  ownWindows,
  apps,
  tabApps,
  appOpening,
  signInOrigins,
  landingOrigins,
  background,
  systemBrowser,
  network,
  senders,
  state,
  frame,
  platform,
  openTab,
  selectTab,
  showLinksTab,
  closeTab,
  newId,
  addProfile,
  storeMailbox,
  handleKey,
  handleWindowKey,
  onWheelZoom,
  onWindowNavigated,
  preloadFor,
  prepareSession,
  updatePages,
  onFocus,
  onOwnWindowFocus,
  onMoved,
  onStrayFocus,
  onFront,
  onPageChange,
  onLoaded,
  onPageGone,
  onNavigated,
  onFound,
  log,
}: TabViewsDeps) => {
  const tabs = new Map<string, TabView>();
  /** A URL a tab was opened or sent to, for its next load. */
  const pendingUrls = new Map<string, string>();
  /** The URL a tab's view was asked to load, until its page commits one. */
  const asked = new Map<string, string>();
  /**
   * How many redirects of each tab's page went to sign-in, so a load one
   * replaced, which rejects as aborted, is no failure.
   */
  const toSignIn = new Map<string, number>();
  const listeners = new Set<() => void>();
  const launch = createLaunchTurn({
    isLoading: (key) => tabs.get(key)?.status.kind === "loading",
    hasView: (key) => tabs.has(key),
    onTurnEnd: () => {
      reconcile(state());
    },
  });
  /**
   * The tabs put to sleep, which stay without a view while they are selected,
   * until woken. Not kept across launches.
   */
  const sleeping = new Set<string>();
  /** The tabs being opened in the background, whose pages load at once, hidden. */
  const behind = new Set<string>();
  let front: string | undefined;
  /** The tabs on screen and the split that places them, as last planned. */
  let onScreen: Pick<ViewPlan, "shown" | "panes"> = { shown: [] };
  /**
   * The panes' tree as a gap's drag has it, which places them until the
   * drag ends and its result is stored.
   */
  let preview: PaneTree | undefined;
  let shownKeys = new Set<string>();
  /** The tabs whose views are in their own windows, and where. */
  const inWindows = new Map<string, OwnWindowPlace & { key: TabKey }>();
  /** Each tab's own page, by its webContents' id. */
  const pageViews = new Map<number, string>();
  /** Where each tab's view was last placed in its window. */
  const placed = new Map<string, Rectangle>();
  /** A tab a page's link opened, and the tab of that page. */
  const openedFrom = new Map<string, TabKey>();
  /**
   * The links tabs sent a link whose load has not started, and those whose
   * load of one is under way: each unloads past its page's `beforeunload`,
   * the unsaved work there lost, as v3's links tab did. A load is known by
   * its own token, so a link that replaces another keeps its tab unloading
   * when the first one's aborted load settles.
   */
  const linkWaiting = new Set<string>();
  const linkLoading = new Map<string, object>();

  const laidOut = (): Pick<ViewPlan, "shown" | "panes"> =>
    preview && onScreen.panes ? { ...onScreen, panes: preview } : onScreen;

  /** The page area, whose top left is 0, 0. */
  const pageArea = (): Rectangle => {
    const { width, height } = contentViewBounds(
      window.getContentAreaSize(),
      frame(),
      platform
    );

    return { x: 0, y: 0, width, height };
  };

  /**
   * A view on its own fills the page area; a pane's is inset by the focus
   * ring's width, so the shell's ring around the focused one shows.
   */
  const place = (key: string, view: ContentView) => {
    const own = inWindows.get(key);
    const setBounds = (bounds: Rectangle) => {
      placed.set(key, bounds);
      view.setBounds(bounds);
    };

    if (own) {
      setBounds(own.pageBounds());
      view.setBorderRadius(OWN_WINDOW_RADIUS);

      return;
    }

    const area = contentViewBounds(
      window.getContentAreaSize(),
      frame(),
      platform
    );
    const { radius } = viewFrame(frame());
    const profileId = onScreen.shown[0]?.profileId;
    const pane = onScreen.panes
      ? placeShown(laidOut(), area).find(
          ({ tabId }) =>
            profileId !== undefined && tabKey({ profileId, tabId }) === key
        )
      : undefined;

    if (pane) {
      const { x, y, width, height } = pane.bounds;

      setBounds({
        x: x + FOCUS_RING,
        y: y + FOCUS_RING,
        width: Math.max(0, width - 2 * FOCUS_RING),
        height: Math.max(0, height - 2 * FOCUS_RING),
      });
      view.setBorderRadius(radius - FOCUS_RING);
    } else {
      setBounds(area);
      view.setBorderRadius(radius);
    }
  };

  const placeAll = () => {
    for (const [key, tab] of tabs) {
      place(key, tab.view);
    }
  };

  const pages = createPageWriter(async (updates) => {
    try {
      await updatePages(updates);
    } catch (error) {
      log("tab-pages-save-failed", { error: scrub.error(error) });
    }
  });

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  /**
   * The one test of whether a view shows: a tab on screen's or in its own
   * window, while its page can.
   */
  const shows = (key: string, tab: TabView) =>
    (shownKeys.has(key) || inWindows.has(key)) && showsView(tab.status);

  const showFront = () => {
    for (const [key, tab] of tabs) {
      tab.view.setVisible(shows(key, tab));
    }
  };

  const urlToLoad = (key: string, { profileId, tabId }: TabKey) => {
    const pending = pendingUrls.get(key);

    if (pending !== undefined) {
      pendingUrls.delete(key);

      return pending;
    }

    const tab = findTab(state(), { profileId, tabId });
    const app = tab && findApp(apps, tab.app);

    return tab && app
      ? restoreUrl(apps, app, tab.url, appHome(state(), profileId, app))
      : undefined;
  };

  /** A failure arrives as `did-fail-load` too, which the machine hears. */
  const load = async (key: string, view: ContentView, url: string) => {
    asked.set(key, url);

    const replaced = toSignIn.get(key);
    const link = linkWaiting.delete(key) ? {} : undefined;

    if (link) {
      linkLoading.set(key, link);
    }

    try {
      await view.loadURL(url);
    } catch (error) {
      if (toSignIn.get(key) !== replaced) {
        return;
      }

      log("tab-load-rejected", {
        tab: scrub.tab(key),
        code: scrub.code(error),
      });
    } finally {
      if (link && linkLoading.get(key) === link) {
        linkLoading.delete(key);
      }
    }
  };

  /**
   * Where a tab put to sleep from `from` wakes, and the page to keep in
   * state: a load not yet committed is where it was going, a page shown is
   * where it is, and an error or crashed page leaves state's URL.
   */
  const placeOf = (key: string, tab: TabView, from: TabStatus) => {
    const going = asked.get(key);

    if (going !== undefined) {
      return { wake: going, page: going };
    }

    const app = findApp(apps, findTab(state(), tab.key)?.app ?? "");
    const page = tab.view.url();

    return app && page !== "" && isWhereTabIs(from)
      ? {
          wake: restoreUrl(
            apps,
            app,
            page,
            appHome(state(), tab.key.profileId, app)
          ),
          page,
        }
      : undefined;
  };

  const run = (
    key: string,
    tab: TabView,
    effect: TabEffect,
    from: TabStatus,
    onRetryDue: () => void
  ) => {
    switch (effect.kind) {
      case "load": {
        const url = urlToLoad(key, tab.key);

        if (url !== undefined) {
          load(key, tab.view, url);
        }

        break;
      }
      case "reload": {
        tab.view.reload();
        break;
      }
      // The page writer may not have put the place in state yet, so it is
      // the next load's URL, and written at once in case the app quits.
      case "discard": {
        const kept = placeOf(key, tab, from);

        if (kept) {
          if (!pendingUrls.has(key)) {
            pendingUrls.set(key, kept.wake);
          }

          pages.record({ ...tab.key, url: kept.page });
          pages.writeNow();
        }

        asked.delete(key);
        tabs.delete(key);
        clearTimeout(tab.retry);
        // oxlint-disable-next-line no-use-before-define -- as Close closes a view
        closeView(key, tab.view);
        break;
      }
      case "schedule-retry": {
        clearTimeout(tab.retry);
        tab.retry = setTimeout(() => {
          tab.retry = undefined;
          onRetryDue();
        }, effect.delay);
        break;
      }
      default: {
        break;
      }
    }
  };

  const dispatch = (key: string, event: TabEvent) => {
    const tab = tabs.get(key);

    if (!tab) {
      return;
    }

    const from = tab.status;
    const next = transition(from, event);

    // Committed first, so no reader an effect reaches sees the status left.
    tab.status = next.status;
    launch.settle(key);

    if (!tab.throttled && FIRST_LOAD_ENDED.has(next.status.kind)) {
      tab.throttled = true;
      tab.view.setBackgroundThrottling(true);
    }

    for (const effect of next.effects) {
      run(key, tab, effect, from, () => {
        dispatch(key, { kind: "retry-due" });
      });
    }

    if (next.status !== from) {
      showFront();
      notify();
    }
  };

  const showsPage = (key: string) => {
    const status = tabs.get(key)?.status;

    return status !== undefined && isWhereTabIs(status);
  };

  /** The app whose zoom the tab's page at `url` takes, its own for a URL no app claims. */
  const zoomAppOf = (tabKeyed: TabKey, url: string) =>
    zoomAppFor(apps, url, findTab(state(), tabKeyed)?.app);

  const zoomOf = (tabKeyed: TabKey, url: string) => {
    const app = zoomAppOf(tabKeyed, url);

    return app === undefined
      ? 1
      : profileZoom(state(), tabKeyed.profileId, app);
  };

  const onEvent = (key: string, tabKeyed: TabKey, event: ContentViewEvent) => {
    switch (event.kind) {
      case "loaded": {
        dispatch(key, { kind: "loaded" });
        onPageChange(tabKeyed);

        const view = tabs.get(key)?.view;

        if (view) {
          onLoaded(tabKeyed, { url: view.url, evaluate: view.evaluate });
        }

        break;
      }
      case "failed-to-load": {
        log("tab-load-failed", {
          tab: scrub.tab(key),
          host: scrub.host(event.url),
          code: event.code,
          name: scrub.code(event.name),
        });
        dispatch(key, {
          kind: "failed-to-load",
          reason: { code: event.code, name: event.name },
        });
        onPageGone(tabKeyed);
        break;
      }
      case "crashed": {
        log("tab-page-gone", {
          tab: scrub.tab(key),
          reason: scrub.token(event.reason),
        });
        dispatch(key, { kind: "crashed", reason: event.reason });
        onPageGone(tabKeyed);
        break;
      }
      case "navigated": {
        asked.delete(key);

        if (showsPage(key)) {
          pages.record({ ...tabKeyed, url: event.url });
        }

        const navigatedTab = tabs.get(key);

        if (navigatedTab && !event.inPage) {
          navigatedTab.title = "";
          navigatedTab.view.setZoomFactor(zoomOf(tabKeyed, event.url));
          // oxlint-disable-next-line no-use-before-define -- a tab navigates only once the views exist
          void keepMailbox(tabKeyed, event.url);
        }

        onNavigated(tabKeyed, event.inPage ?? false);

        notify();
        break;
      }
      case "load-started":
      case "load-stopped": {
        notify();
        break;
      }
      case "titled": {
        const titledTab = tabs.get(key);

        if (titledTab) {
          titledTab.title = event.title;
        }

        if (showsPage(key)) {
          pages.record({ ...tabKeyed, title: event.title });
          onPageChange(tabKeyed);
        }

        break;
      }
      default: {
        break;
      }
    }
  };

  /**
   * The URL waits for the tab's next load. Committing the tab makes it the
   * front one, or in the background gives it a hidden view, whose first load
   * takes the URL; a tab that was loaded already is sent to it after. The
   * tab it opened, or nothing where it opened none.
   */
  const openWith = async <Opened>(
    key: string,
    url: string,
    how: OpenHow,
    commit: () => Promise<Opened>
  ): Promise<Opened | undefined> => {
    pendingUrls.set(key, url);
    // oxlint-disable-next-line no-use-before-define -- the link wakes the tab it opens in
    wake(key);

    if (how === "background") {
      behind.add(key);
    }

    try {
      const opened = await commit();

      if (!opened) {
        pendingUrls.delete(key);
      } else if (pendingUrls.has(key)) {
        dispatch(key, { kind: "navigate" });
      }

      return opened;
    } catch (error) {
      pendingUrls.delete(key);
      log("tab-open-failed", { code: scrub.code(error) });
    } finally {
      // Committing the tab gave it its view, which it keeps from now on.
      behind.delete(key);
    }
  };

  const openAsTab = (
    profileId: string,
    app: App,
    url: string,
    after?: string,
    split?: PaneDirection,
    how: OpenHow = "foreground",
    from?: TabKey
  ) => {
    const profile = state().profiles.find(
      (candidate) => candidate.id === profileId
    );
    const existing =
      app.singleInstance && profile
        ? knownTabs(profile).find((tab) => tab.app === app.id)
        : undefined;
    const tabId = existing?.id ?? newTabId(app, newId);
    const key = tabKey({ profileId, tabId });

    if (from && !existing) {
      openedFrom.set(key, from);
    }

    return openWith(key, url, how, () =>
      openTab(profileId, app, url, tabId, after, split, how)
    );
  };

  /**
   * Sends `url` to the profile's links tab for `app`, if it has one, which
   * loads it as a link sent to it and is shown; says whether it had one.
   * Never adds it to `openedFrom`, so a link that turns out a download
   * leaves it on its page.
   */
  const takeLink = (profileId: string, app: App, url: string) => {
    const profile = state().profiles.find(({ id }) => id === profileId);
    const tab = profile && linksTab(profile, app.id);

    if (!tab) {
      return false;
    }

    const keyed = { profileId, tabId: tab.id };
    const key = tabKey(keyed);

    linkWaiting.add(key);
    log("link-to-links-tab", { tab: scrub.tab(keyed) });
    void (async () => {
      await openWith(key, url, "foreground", async () => {
        await showLinksTab(keyed);

        return true;
      });

      // The load that took it started; one with no page yet waits for it.
      if (!pendingUrls.has(key)) {
        linkWaiting.delete(key);
      }
    })();

    return true;
  };

  /**
   * Keeps the mailbox the profile's Gmail tab landed on, so its home is
   * where it last was and never a mailbox Gmail sent it away from.
   */
  const keepMailbox = async (key: TabKey, url: string) => {
    const app = findApp(apps, findTab(state(), key)?.app ?? "");
    const landed =
      app?.id === "gmail"
        ? landedMailbox(url, new URL(app.home).origin)
        : undefined;

    if (!landed) {
      return;
    }

    try {
      await storeMailbox(key.profileId, landed.delegatedAccountId);
    } catch (error) {
      log("mailbox-store-failed", { error: scrub.error(error) });
    }
  };

  const routing = createWindowOpenRouting({
    apps: tabApps,
    appOpening,
    signInOrigins,
    systemBrowser,
    openerApp: (key) => findTab(state(), key)?.app ?? "",
    openAsTab: async (from, app, url, how) => {
      await openAsTab(
        from.profileId,
        app,
        url,
        undefined,
        undefined,
        how,
        from
      );
    },
    takeLink,
    addProfile,
    log,
  });

  /**
   * Sends a redirect of the tab's page to Google's marketing sites, as a
   * signed-out session gets, to sign-in instead, until three in a minute
   * show sign-in sending it back.
   */
  const signInRedirect = (key: string, app: App | undefined) => {
    const guarded: number[] = [];

    return (url: string) => {
      const [signInOrigin] = signInOrigins;
      const target =
        app && signInOrigin !== undefined
          ? signInTarget(url, { landingOrigins, signInOrigin, app })
          : undefined;

      if (target === undefined) {
        return;
      }

      const now = Date.now();

      if (!allowsGuard(guarded, now)) {
        log("sign-in-redirect-loop", { tab: scrub.tab(key) });

        return;
      }

      guarded.push(now);

      // The newest are all the limit reads, as each is newer than the last.
      if (guarded.length > SIGN_IN_REDIRECT_LIMIT) {
        guarded.shift();
      }

      asked.set(key, target);
      toSignIn.set(key, (toSignIn.get(key) ?? 0) + 1);
      log("sign-in-redirect", { tab: scrub.tab(key), host: scrub.host(url) });

      return target;
    };
  };

  const icon = windowIcon(platform);

  const create = (key: string, tabKeyed: TabKey) => {
    const partition = profilePartition(tabKeyed.profileId);

    prepareSession(partition);

    const app = findTab(state(), tabKeyed)?.app ?? "";
    const registered = findApp(apps, app);
    const preload = preloadFor(app);
    const guardFrame = createClippedFrameGuard();
    const view = window.addContentView({
      partition,
      muted: registered?.pageMuted === true,
      deprecatedPaste: registered?.deprecatedPaste === true,
      childPastes: (url: string) =>
        registered !== undefined && childPastesAt(apps, registered, url),
      zoomFactor: zoomOf(tabKeyed, ""),
      childZoomFactor: (url: string) =>
        windowZoom(apps, state(), tabKeyed.profileId, url),
      onMainFrameRedirect: signInRedirect(key, registered),
      letsUnload: () => linkWaiting.has(key) || linkLoading.has(key),
      backgroundThrottling: false,
      ...(preload !== undefined && {
        preload,
        childPreload: (url: string) =>
          appForUrl(apps, url)?.id === app ? preload : undefined,
      }),
      background,
      ...(icon !== undefined && { windowIcon: icon }),
      onWindowOpen: (url, request) =>
        routing.onWindowOpen(tabKeyed, url, request),
      onChildNavigation: (url) => routing.onChildNavigation(tabKeyed, url),
      onFrameNavigation: (navigation) => {
        const answer = guardFrame(navigation, view.url());

        // Never routed as a window open: a link of a sender's that names a
        // Google app, Gmail's compose or Add another account would otherwise
        // open a tab, a window or a profile on one click.
        if (answer === "link") {
          routing.openLink(navigation.url);
        }

        return answer === "allow" ? "allow" : "deny";
      },
      onWebContents: (webContentsId, role, openedAt) => {
        if (role === "child-window") {
          return senders.register(webContentsId, {
            role,
            ...tabKeyed,
            ...(openedAt !== undefined && { openedAt }),
          });
        }

        const drop = senders.register(webContentsId, { role, ...tabKeyed });

        pageViews.set(webContentsId, key);

        return () => {
          pageViews.delete(webContentsId);
          openedFrom.delete(key);
          drop();
        };
      },
      onEvent: (event) => {
        onEvent(key, tabKeyed, event);
      },
      onKey: handleKey,
      onWindowKey: handleWindowKey,
      onWheelZoom,
      onWindowNavigated,
      // A press, below, selects the pane; focus alone does not.
      onFocus: () => {
        if (inWindows.has(key)) {
          onOwnWindowFocus(tabKeyed);
        } else if (key !== front && front !== undefined) {
          onStrayFocus();
        } else {
          onFocus();
        }
      },
      onPointerDown: () => {
        if (key !== front && shownKeys.has(key)) {
          void selectTab(tabKeyed);
        }
      },
      onFound: (result) => {
        onFound(tabKeyed, result);
      },
    });

    place(key, view);
    log("view-created", { tab: scrub.tab(tabKeyed), app: scrub.token(app) });

    return view;
  };

  const closeView = (key: string, view: ContentView) => {
    try {
      view.close();
      log("view-closed", { tab: scrub.tab(key) });
    } catch (error) {
      log("view-close-failed", {
        tab: scrub.tab(key),
        error: scrub.error(error),
      });
    }
  };

  /** Drops what a closed tab, with a view or without, left waiting. */
  const forget = (key: string) => {
    pendingUrls.delete(key);
    asked.delete(key);
    toSignIn.delete(key);
    linkWaiting.delete(key);
    linkLoading.delete(key);
    pages.forget(key);
  };

  const close = (key: string, tab: TabView) => {
    tabs.delete(key);
    placed.delete(key);
    launch.settle(key);
    forget(key);
    clearTimeout(tab.retry);
    closeView(key, tab.view);
  };

  /**
   * The tab under `key` as what Meru asks of it sees it: none once the main
   * window is gone, as Meru quits, since the pages went with it and a
   * page's getters then throw, while a page forgotten as it goes still
   * refreshes the menu, which reads the front tab's.
   */
  const live = (key: string) =>
    window.isDestroyed() ? undefined : tabs.get(key);

  const frontTab = () => (front === undefined ? undefined : live(front));

  /** The tab `key` names, or the front tab without one. */
  const target = (key: TabKey | undefined) =>
    key === undefined ? frontTab() : live(tabKey(key));

  /** Places every view again; the shell hears of the panes' new places. */
  const relayout = () => {
    if (window.isDestroyed()) {
      return;
    }

    placeAll();

    if (onScreen.panes) {
      notify();
    }
  };

  window.onContentAreaResize(relayout);
  ownWindows.onResize((key) => {
    const tab = tabs.get(tabKey(key));

    if (tab && inWindows.has(tabKey(key))) {
      place(tabKey(key), tab.view);
    }
  });

  network.onOnline(() => {
    for (const key of tabs.keys()) {
      dispatch(key, { kind: "online" });
    }
  });

  /**
   * The views the window should have, after a closed tab leaves `sleeping`
   * and a sleeping tab selected anew wakes.
   */
  const plan = (current: State) => {
    const known = new Set(
      current.profiles.flatMap((profile) =>
        knownTabs(profile).map((tab) =>
          tabKey({ profileId: profile.id, tabId: tab.id })
        )
      )
    );

    for (const key of sleeping) {
      if (!known.has(key)) {
        sleeping.delete(key);
        forget(key);
      }
    }

    // An unpinned tab in its own window never sleeps, so one moved out
    // wakes; a pinned one sleeps there with its window closed.
    for (const profile of current.profiles) {
      for (const tab of knownTabs(profile).filter(
        (each) => inOwnWindow(each) && !isPinned(each)
      )) {
        sleeping.delete(tabKey({ profileId: profile.id, tabId: tab.id }));
      }
    }

    const waiting = launch.waiting();
    const planOnce = () =>
      planViews(
        current,
        [...tabs.keys()],
        launch.launched,
        sleeping,
        waiting,
        behind
      );
    const planned = planOnce();
    const selected = planned.front && tabKey(planned.front);

    return selected !== front &&
      selected !== undefined &&
      sleeping.delete(selected)
      ? planOnce()
      : planned;
  };

  /**
   * Takes away a view the window should no longer have: a sleeping
   * profile's tab sleeps, keeping its place, as Sleep would put it, and any
   * other is closed. A sleeping profile's Open at Launch tabs open again, in
   * their turn, once it wakes.
   */
  const drop = (current: State, key: string, tab: TabView) => {
    const profile = current.profiles.find(
      (candidate) => candidate.id === tab.key.profileId
    );

    if (profile && hasNoPages(current, profile) && findTab(current, tab.key)) {
      dispatch(key, { kind: "sleep" });
    }

    // A view that had not started a load has no page to keep.
    if (tabs.get(key) === tab) {
      close(key, tab);
    }
  };

  /** Takes what the plan shows; says whether that moves any view. */
  const putOnScreen = (next: ViewPlan) => {
    // Only panes place a view anywhere but the whole page area.
    const moved =
      !isEqual(next.panes, onScreen.panes) ||
      (next.panes !== undefined && !isEqual(next.shown, onScreen.shown));

    onScreen = { shown: next.shown, ...(next.panes && { panes: next.panes }) };
    shownKeys = new Set(next.shown.map(tabKey));

    if (
      preview &&
      !isEqual(next.panes && paneTabs(next.panes), paneTabs(preview))
    ) {
      preview = undefined;
    }

    return moved;
  };

  /** The other panes' pages load as they come on screen with the split. */
  const openPanes = (created: ReadonlySet<string>) => {
    for (const key of shownKeys) {
      if (key !== front && created.has(key)) {
        dispatch(key, { kind: "open" });
      }
    }
  };

  /** A tab opened in the background loads as its view is made, hidden. */
  const openBehind = (created: ReadonlySet<string>) => {
    for (const key of behind) {
      if (created.has(key)) {
        dispatch(key, { kind: "open" });
      }
    }
  };

  /**
   * Puts each view the plan gives a window of its own in that window, a new
   * one loading there, and each that left one back in the main window,
   * closing the window; says whether any moved. A view moves with its page
   * as it is.
   */
  const placeWindows = (next: ViewPlan, created: ReadonlySet<string>) => {
    const planned = new Map(next.windows.map((key) => [tabKey(key), key]));
    let moved = false;

    for (const [key, own] of inWindows) {
      if (planned.has(key)) {
        continue;
      }

      inWindows.delete(key);

      const tab = tabs.get(key);

      if (tab) {
        tab.view.moveTo(window.host);
        place(key, tab.view);
        onMoved(own.key);
      }

      ownWindows.close(own.key);
      moved = true;
    }

    for (const [key, keyed] of planned) {
      const tab = tabs.get(key);

      if (!tab || inWindows.has(key)) {
        continue;
      }

      const own = ownWindows.open(keyed);

      inWindows.set(key, { ...own, key: keyed });
      tab.view.moveTo(own.host);
      place(key, tab.view);
      onMoved(keyed);
      moved = true;

      if (created.has(key)) {
        dispatch(key, { kind: "open" });
      }
    }

    return moved;
  };

  const openLaunchTabs = (next: ViewPlan) => {
    launch.begin(next);

    for (const key of next.opening) {
      dispatch(tabKey(key), { kind: "open" });
    }
  };

  /** Creates, closes, shows and hides views until the window matches. */
  const apply = (current: State) => {
    for (const profile of current.profiles) {
      if (hasNoPages(current, profile)) {
        launch.again(profile.id);
      }
    }

    const next = plan(current);
    const selected = next.front && tabKey(next.front);
    const planned = new Map(next.views.map((key) => [tabKey(key), key]));
    const created = new Set<string>();
    let changed = false;

    for (const [key, tab] of tabs) {
      if (!planned.has(key)) {
        drop(current, key, tab);
        changed = true;
      }
    }

    const placesChanged = putOnScreen(next);

    for (const [key, tabKeyed] of planned) {
      if (!tabs.has(key)) {
        created.add(key);
        tabs.set(key, {
          key: tabKeyed,
          view: create(key, tabKeyed),
          status: { kind: "unloaded" },
          retry: undefined,
          throttled: false,
        });
      }
    }

    openLaunchTabs(next);

    // Another front, or the front tab woken with a new view to load.
    const frontMoved =
      selected !== front || (front !== undefined && created.has(front));

    front = selected;

    if (frontMoved && front !== undefined) {
      dispatch(front, { kind: "select" });
    }

    openPanes(created);
    openBehind(created);

    const windowsChanged = placeWindows(next, created);

    if (placesChanged) {
      placeAll();
    }

    showFront();

    if (frontMoved) {
      onFront();
    }

    // The find bar follows the front, the overlay's view the panes, and the
    // shell's titlebars the windows.
    if (changed || frontMoved || placesChanged || windowsChanged) {
      notify();
    }
  };

  const reconcile = (current: State) => {
    // Meru is quitting once the main window is gone; its views go with it.
    if (!window.isDestroyed()) {
      apply(current);
    }
  };

  /**
   * Takes the tab out of sleep. The front tab, which selecting would not
   * change, gets its view again at once; any other gets one when selected.
   */
  const wake = (key: string) => {
    if (sleeping.delete(key) && key === front) {
      reconcile(state());
    }
  };

  /**
   * Frees the tab's page, keeping where it was for when it is selected
   * again or woken; the front tab stays the front, with no page. A pinned
   * tab in its own window sleeps with its window closed; an unpinned one
   * never sleeps.
   */
  const sleep = (key: TabKey) => {
    const keyed = tabKey(key);
    const tab = findTab(state(), key);
    const windowed = inWindows.has(keyed);

    if (!tabs.has(keyed) || (windowed && !(tab && isPinned(tab)))) {
      return;
    }

    sleeping.add(keyed);
    dispatch(keyed, { kind: "sleep" });

    if (windowed) {
      reconcile(state());
    }

    if (keyed === front) {
      onFront();
    }
  };

  /**
   * Gives a pinned tab in its own window that has no page one there, at
   * the place it kept, its window opened without focus; nothing for any
   * other tab, or one with a page.
   */
  const wakeInWindow = (key: TabKey) => {
    const keyed = tabKey(key);
    const tab = findTab(state(), key);

    if (!tab || !inOwnWindow(tab) || !isPinned(tab) || tabs.has(keyed)) {
      return;
    }

    sleeping.delete(keyed);
    behind.add(keyed);

    try {
      reconcile(state());
    } finally {
      behind.delete(keyed);
    }
  };

  /** The profile's tabs that have a page now. */
  const pagesOf = (profileId: string) =>
    [...tabs.values()]
      .filter((tab) => tab.key.profileId === profileId)
      .map((tab) => tab.key);

  /** Selects the tab, waking it if it sleeps. */
  const select = async (key: TabKey) => {
    wake(tabKey(key));
    await selectTab(key);
  };

  return {
    reconcile,
    /**
     * Answers a window a page asks to open, and a place a window it opened is
     * going, as for a page of the tab `key` names, whether that tab has a
     * view or not.
     */
    windowOpening: {
      onWindowOpen: routing.onWindowOpen,
      onChildNavigation: routing.onChildNavigation,
    },
    /**
     * Closes a tab a link opened whose page started a download before it
     * committed, so it has nothing to show, and selects the tab of the page
     * that opened it again if it was still the one selected.
     */
    closeIfOnlyDownloading: (webContentsId: number) => {
      const key = pageViews.get(webContentsId);
      const from = key === undefined ? undefined : openedFrom.get(key);
      const tab = key === undefined ? undefined : live(key);

      if (!from || !tab || tab.view.url() !== "") {
        return;
      }

      const current = state();
      const wasSelected =
        current.selectedProfileId === tab.key.profileId &&
        current.profiles.find((profile) => profile.id === tab.key.profileId)
          ?.selectedTabId === tab.key.tabId;

      log("download-tab-closed");
      void (async () => {
        try {
          await closeTab(tab.key, { record: false });

          if (wasSelected && findTab(state(), from)) {
            await selectTab(from);
          }
        } catch (error) {
          log("download-tab-close-failed", { error: scrub.error(error) });
        }
      })();
    },
    /**
     * Opens `url` as a tab of `app` in the profile, selected there unless
     * `how` asks for the background, or sends a single-instance app's one
     * tab to it, loading it in the view now or as the view is first made; in
     * the background the view is made at once, hidden.
     */
    open: openAsTab,
    /**
     * Sends a link to `app`'s page to the profile's links tab, which loads
     * and shows it, where the profile has one; says whether it had.
     */
    takeLink,
    /**
     * Puts a closed tab back as `key`, its page loading `url` afresh as the
     * new tab's first load, whatever its app restores; `commit` is the
     * change that adds the tab, and says whether it did.
     */
    reopen: (key: TabKey, url: string, commit: () => Promise<boolean>) =>
      openWith(tabKey(key), url, "foreground", commit),
    /** The URL the tab's next load takes, a link sent to it asleep among them. */
    pendingUrl: (key: TabKey) => pendingUrls.get(tabKey(key)),
    /** Writes the pages' last URLs and titles now, as the app quits. */
    writePages: () => {
      pages.writeNow();
    },
    /** What the machine has to hear from the tab's controls. */
    retry: (key: TabKey) => {
      dispatch(tabKey(key), { kind: "retry" });
    },
    /**
     * Loads the tab's page again; one that failed or crashed, its URL. One
     * asleep, with no page, is woken and selected.
     */
    reload: async (key: TabKey) => {
      const keyed = tabKey(key);

      if (tabs.has(keyed)) {
        dispatch(keyed, { kind: "reload" });
      } else {
        await select(key);
      }
    },
    /** Loads the front tab's page again, as `reload` does. */
    reloadFront: () => {
      if (front === undefined) {
        return;
      }

      if (tabs.has(front)) {
        dispatch(front, { kind: "reload" });
      } else {
        wake(front);
      }
    },
    select,
    wakeInWindow,
    /** Whether the front tab was put to sleep, and so has no page. */
    frontAsleep: () => front !== undefined && !tabs.has(front),
    sleep,
    /**
     * Puts each of the profile's pages but Gmail's to sleep, so none writes
     * its site data back while that data is deleted. A tab in its own window
     * keeps its page, since it never sleeps.
     */
    sleepAllButGmail: (profileId: string) => {
      const current = state();

      for (const key of pagesOf(profileId)) {
        if (
          findTab(current, key)?.app !== "gmail" &&
          !inWindows.has(tabKey(key))
        ) {
          sleep(key);
        }
      }
    },
    /**
     * Loads each of the profile's pages again, so none runs on data that was
     * deleted, and gives each tab shown in the main window its page again,
     * the front tab and the panes beside it, if it was put to sleep.
     */
    reloadProfile: (profileId: string) => {
      for (const key of pagesOf(profileId)) {
        dispatch(tabKey(key), { kind: "reload" });
      }

      // What the main window shows is the selected profile's.
      if (state().selectedProfileId !== profileId) {
        return;
      }

      let woken = false;

      for (const key of shownKeys) {
        woken = sleeping.delete(key) || woken;
      }

      if (woken) {
        reconcile(state());
      }
    },
    /**
     * Where the page of the tab `key` names, or of the front tab, can go and
     * whether it loads, or `null` with no such page.
     */
    navigation: (key?: TabKey): Navigation | null =>
      target(key)?.view.navigation() ?? null,
    /** Each on the page of the tab `key` names, or of the front tab. */
    goBack: (key?: TabKey) => {
      target(key)?.view.goBack();
    },
    goForward: (key?: TabKey) => {
      target(key)?.view.goForward();
    },
    stopFront: (key?: TabKey) => {
      target(key)?.view.stop();
    },
    /**
     * The profile and app whose zoom the page of the tab `key` names takes,
     * or the front tab's, the focused pane's in a split; nothing for a tab
     * with no page.
     */
    zoomTarget: (key?: TabKey): ZoomTarget | undefined => {
      const tab = target(key);
      const app = tab && zoomAppOf(tab.key, tab.view.url());

      return tab && app !== undefined
        ? { profileId: tab.key.profileId, appId: app }
        : undefined;
    },
    /** Sets each of the profile's pages to its app's factor as stored now. */
    applyZoom: (profileId: string) => {
      for (const tab of tabs.values()) {
        if (tab.key.profileId === profileId) {
          tab.view.setZoomFactor(zoomOf(tab.key, tab.view.url()));
        }
      }
    },
    /**
     * The factor of a window a page of the profile opened, or Meru's compose
     * window, at `url`: the profile's Gmail factor on a Gmail page, else 1.
     */
    windowZoom: (profileId: string, url: string) =>
      windowZoom(apps, state(), profileId, url),
    /** The tabs whose views are in their own windows. */
    windowTabs: (): TabKey[] => [...inWindows.values()].map(({ key }) => key),
    /** Whether the tab's view is in its own window. */
    inWindow: (key: TabKey) => inWindows.has(tabKey(key)),
    /** Whether the tab's page is in its own window and shows there. */
    showsInWindow: (key: TabKey) => {
      const keyed = tabKey(key);
      const tab = live(keyed);

      return inWindows.has(keyed) && tab !== undefined && shows(keyed, tab);
    },
    /** What focuses the page in the tab's own window, while it shows. */
    ownWindowFocuser: (key: TabKey) => {
      const keyed = tabKey(key);
      const tab = live(keyed);

      return inWindows.has(keyed) && tab && shows(keyed, tab)
        ? tab.view.focus
        : undefined;
    },
    /** Places every view again, as the sidebar and the footer now have it, loading nothing. */
    relayout,
    /** What focuses the front tab's view; nothing unless it is showing. */
    focuser: () => {
      const tab = front === undefined ? undefined : live(front);

      return front !== undefined && tab && shows(front, tab)
        ? tab.view.focus
        : undefined;
    },
    /**
     * The front tab, while its page shows; a tab asleep, failed or not yet
     * loaded has no page to search.
     */
    findable: (): TabKey | undefined => {
      const tab = frontTab();

      return front !== undefined && tab && shows(front, tab)
        ? tab.key
        : undefined;
    },
    /** Whether the tab's page shows, in the main window or its own. */
    isShown: (key: TabKey) => {
      const keyed = tabKey(key);
      const tab = live(keyed);

      return tab !== undefined && shows(keyed, tab);
    },
    /**
     * The tab's page shown at `point` in the content of the window of that
     * id, with its web contents' id and where its view sits; none over the
     * titlebar, a gap between panes or a tab with no page shown.
     */
    pageAt: (
      windowId: number,
      point: { x: number; y: number }
    ): SwipePage<TabKey> | undefined => {
      for (const [id, key] of pageViews) {
        const tab = live(key);
        const bounds = placed.get(key);
        const { hostId } = inWindows.get(key)?.host ?? window.host;

        if (
          tab &&
          bounds &&
          hostId === windowId &&
          shows(key, tab) &&
          containsPoint(bounds, point)
        ) {
          return { key: tab.key, id, bounds };
        }
      }
    },
    /** The tab whose page is that web contents, while it is. */
    tabOfPage: (id: number): TabKey | undefined => {
      const key = pageViews.get(id);

      return key === undefined ? undefined : live(key)?.key;
    },
    /** Whether the tab has a page, shown or hidden; one closed or asleep has none. */
    hasPage: (key: TabKey) => tabs.has(tabKey(key)),
    /** Whether the tab's page is playing sound; one with no page is not. */
    audible: (key: TabKey) => live(tabKey(key))?.view.audible() ?? false,
    /** Searches the tab's page, if it has a view; answers the search's id. */
    findInPage: (key: TabKey, term: string, options: FindOptions) =>
      live(tabKey(key))?.view.findInPage(term, options),
    stopFindInPage: (key: TabKey, keepSelection: boolean) => {
      live(tabKey(key))?.view.stopFindInPage(keepSelection);
    },
    /** Whether any tab of the profile has a view, shown or hidden. */
    hasView: (profileId: string) =>
      [...tabs.values()].some((tab) => tab.key.profileId === profileId),
    /**
     * The panes on screen while a split shows, each where it sits in the
     * page area and whether its tab was put to sleep; `null` otherwise.
     */
    panes: (): ShellPane[] | null => {
      const profileId = onScreen.shown[0]?.profileId;

      if (!onScreen.panes || profileId === undefined) {
        return null;
      }

      return placeShown(laidOut(), pageArea()).map(({ tabId, bounds }) => ({
        tabId,
        ...bounds,
        asleep: sleeping.has(tabKey({ profileId, tabId })),
      }));
    },
    /** The gaps between the panes on screen, each a handle; none without. */
    handles: (): ShellHandle[] => {
      const { panes } = laidOut();

      return panes
        ? paneHandles(panes, pageArea()).map(({ bounds, ...handle }) => ({
            ...handle,
            ...bounds,
          }))
        : [];
    },
    /** The page area's size, which the panes share. */
    areaSize: (): Size => {
      const { width, height } = pageArea();

      return { width, height };
    },
    /**
     * Places the panes as `tree`, the panes on screen with other sizes, while
     * a gap is dragged; `undefined` places them as stored again. Nothing
     * for a tree of other panes.
     */
    preview: (tree: PaneTree | undefined) => {
      const next =
        tree &&
        onScreen.panes &&
        isEqual(paneTabs(tree), paneTabs(onScreen.panes))
          ? tree
          : undefined;

      if (isEqual(next, preview)) {
        return;
      }

      preview = next;
      placeAll();
      notify();
    },
    /**
     * Where the tab's page is and, once it has said, what it is called, now
     * rather than as last saved; nothing for a tab with no view.
     */
    page: (key: TabKey) => {
      const tab = live(tabKey(key));

      return tab && { url: tab.view.url(), title: tab.title };
    },
    /** Runs a constant of main's in the tab's page; nothing for a tab with no view. */
    evaluate: (key: TabKey, expression: string) =>
      live(tabKey(key))?.view.evaluate(expression),
    /** Each tab's status; one with no view, asleep or never loaded, is unloaded. */
    status: (key: TabKey): TabStatus =>
      live(tabKey(key))?.status ?? { kind: "unloaded" },
    onChange: (listener: () => void) => {
      listeners.add(listener);
    },
  };
};
