import path from "node:path";

import { noop } from "es-toolkit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WINDOW_ICON } from "#core/app-identity.ts";
import { APPS, entitledApps } from "#core/apps.ts";
import type { App, AppOpening } from "#core/apps.ts";
import type { FoundInPage } from "#core/find.ts";
import { recordInto } from "#core/log.fake.ts";
import type { Platform } from "#core/platform.ts";
import type { OpenAppsIn } from "#core/settings.ts";
import type { SidebarState } from "#core/sidebar.ts";
import { LANDING_ORIGINS } from "#core/sign-in-redirect.ts";
import { gmailTab, knownTabs, newProfile } from "#core/state.ts";
import type { State } from "#core/state.ts";
import { tabKey } from "#core/tabs.ts";
import type { TabKey } from "#core/tabs.ts";
import type { Size } from "#core/window-bounds.ts";
import { SIGN_IN_ORIGINS } from "#core/window-open.ts";
import type {
  ContentViewEvent,
  ContentViewOptions,
  Navigation,
} from "#platform/content-view.ts";

import { createTabShower } from "./google-app-notifications.ts";
import { createProfiles } from "./profiles.ts";
import { createSenderRegistry } from "./senders.ts";
import { LAUNCH_TURN_MS, createTabViews } from "./tab-views.ts";
import type { LoadedPage } from "./tab-views.ts";

const GMAIL = "https://mail.google.com/mail/u/0";

const CALENDAR = "https://calendar.google.com/calendar/r/week";

const REFUSED: ContentViewEvent = {
  kind: "failed-to-load",
  code: -102,
  name: "ERR_CONNECTION_REFUSED",
  url: GMAIL,
};

const initial: State = {
  version: 1,
  profiles: [
    {
      ...newProfile("a", "Default"),
      tabs: [
        { ...gmailTab(), url: `${GMAIL}/#inbox/kept` },
        { id: "c1", app: "calendar", url: CALENDAR, title: "Week" },
      ],
    },
    newProfile("b", "Profile 2"),
  ],
  selectedProfileId: "a",
};

interface FakeView {
  partition: string;
  options: ContentViewOptions;
  bounds: unknown[];
  radii: number[];
  loaded: string[];
  /** The URL its page last committed, which a load does not change until then. */
  committed: string;
  reloads: number;
  visible: boolean | undefined;
  closed: boolean;
  focuses: number;
  /** What the page answers of its history and load, and what was asked of it. */
  navigation: Navigation;
  moves: string[];
  /** Each search asked of the page, and each stop. */
  finds: string[];
  /** The window it is in: the main window's 1, or a tab's own. */
  host: number;
  /** Whether its page plays sound, as the test says. */
  audible: boolean;
  webContentsId: number;
  /** Each `setBackgroundThrottling` asked of it, in order. */
  throttling: boolean[];
  /** The zoom factor it was created at, then each set, in order. */
  zooms: number[];
}

/** The main window's host. */
const MAIN_HOST = 1;

/**
 * The real profiles over a save that only records, a fake window, and a
 * network whose return the test announces.
 */
const setup = async ({
  state = initial,
  apps = APPS,
  tabApps,
  appOpening,
  loadsReject = false,
  whileLoading,
  heldLoads,
  openAppsIn,
  platform = "linux",
}: {
  platform?: Platform;
  /**
   * Where each load leaves the call that settles it, as a slow network
   * would, rather than settling at once.
   */
  heldLoads?: (() => void)[];
  /** Open Google apps in, by profile, Tabs when absent. */
  openAppsIn?: (profileId: string) => OpenAppsIn;
  /** Runs inside each load, before it settles, as the page's redirect would. */
  whileLoading?: (options: ContentViewOptions) => void;
  state?: State;
  /** The registry tab views are given, all of it when absent. */
  apps?: readonly App[];
  /** Each load rejects as Electron's does, quoting the whole URL. */
  loadsReject?: boolean;
  /** The apps a link may open a tab of, every one when absent. */
  tabApps?: () => readonly App[];
  /** Tabs & Google Apps' settings by profile, at their defaults when absent. */
  appOpening?: (profileId: string) => AppOpening;
} = {}) => {
  let size: Size = { width: 1280, height: 800 };
  let sidebar: SidebarState = "wide";
  let trialFooter = false;
  let resize: (() => void) | undefined;
  let online: (() => void) | undefined;
  const views: FakeView[] = [];
  const opened: string[] = [];
  const saves: State[] = [];
  const logs: string[] = [];
  /** Each mailbox stored, by profile. */
  const mailboxes: [string, string | undefined][] = [];
  /** Each session readied, with how many views existed then. */
  const prepared: [string, number][] = [];
  const senders = createSenderRegistry();
  let webContentsIds = 10;
  let ids = 0;
  let fronts = 0;
  let profilesAdded = 0;
  const pageChanges: TabKey[] = [];
  const loads: { key: TabKey; page: LoadedPage }[] = [];
  const gone: TabKey[] = [];
  const focusEvents: string[] = [];
  const found: { key: TabKey; result: FoundInPage }[] = [];
  /** Each own window open, by its tab's key, and its host. */
  const ownWindows = new Map<string, number>();
  const windowEvents: string[] = [];
  let hosts = MAIN_HOST;
  let ownWindowResize: ((key: TabKey) => void) | undefined;
  let mainDestroyed = false;
  const alive = <T>(value: T) => {
    if (mainDestroyed) {
      throw new TypeError("Object has been destroyed");
    }

    return value;
  };

  const profiles = createProfiles({
    initial: state,
    save: (next) => {
      saves.push(next);

      return Promise.resolve();
    },
    newId: () => "unused",
    profileName: (n) => `Profile ${n}`,
    clearSession: () => Promise.resolve(),
    removePartitionFolder: () => Promise.resolve("missing"),
    now: () => 0,
    ...(openAppsIn && { openAppsIn }),
    log: recordInto(logs, {
      // oxlint-disable-next-line no-use-before-define -- read once a line is logged
      profiles: () => profiles.get().profiles,
    }),
  });

  const tabs = createTabViews({
    ownWindows: {
      open: (key) => {
        const keyed = tabKey(key);

        if (!ownWindows.has(keyed)) {
          hosts += 1;
          ownWindows.set(keyed, hosts);
          windowEvents.push(`open ${keyed}`);
        }

        return {
          host: { hostId: ownWindows.get(keyed) ?? 0 },
          pageBounds: () => ({ x: 8, y: 40, width: 984, height: 652 }),
        };
      },
      close: (key) => {
        ownWindows.delete(tabKey(key));
        windowEvents.push(`close ${tabKey(key)}`);
      },
      onResize: (listener) => {
        ownWindowResize = listener;
      },
    },
    window: {
      host: { hostId: MAIN_HOST },
      isDestroyed: () => mainDestroyed,
      getContentAreaSize: () => {
        if (mainDestroyed) {
          throw new Error("Object has been destroyed");
        }

        return size;
      },
      onContentAreaResize: (listener) => {
        resize = listener;
      },
      addContentView: (options) => {
        const view: FakeView = {
          partition: options.partition,
          options,
          bounds: [],
          radii: [],
          loaded: [],
          committed: "",
          reloads: 0,
          visible: undefined,
          closed: false,
          focuses: 0,
          navigation: { canGoBack: false, canGoForward: false, loading: false },
          moves: [],
          finds: [],
          host: MAIN_HOST,
          webContentsId: 0,
          audible: false,
          throttling: [],
          zooms: [options.zoomFactor],
        };

        webContentsIds += 1;
        view.webContentsId = webContentsIds;
        views.push(view);
        options.onWebContents(webContentsIds, "content-view");

        return {
          setBounds: (rectangle) => view.bounds.push(rectangle),
          setBorderRadius: (radius) => view.radii.push(radius),
          reload: () => {
            view.reloads += 1;
          },
          goBack: () => view.moves.push("back"),
          goForward: () => view.moves.push("forward"),
          stop: () => view.moves.push("stop"),
          // As Electron's, a page's getters throw once its window is gone.
          navigation: () => alive(view.navigation),
          url: () => alive(view.committed),
          evaluate: () => Promise.resolve(view.partition),
          loadURL: (url) => {
            view.loaded.push(url);
            // As Electron's view tells of the load starting before it returns.
            options.onEvent({ kind: "load-started" });
            whileLoading?.(options);

            if (heldLoads) {
              const { promise, resolve } = Promise.withResolvers();

              heldLoads.push(() => {
                resolve(undefined);
              });

              return promise.then(noop);
            }

            return loadsReject
              ? Promise.reject(
                  Object.assign(new Error(`ERR_FAILED (-2) loading '${url}'`), {
                    code: "ERR_FAILED",
                    errno: -2,
                  })
                )
              : Promise.resolve();
          },
          setVisible: (visible) => {
            view.visible = visible;
          },
          setBackgroundThrottling: (throttled) => {
            view.throttling.push(throttled);
          },
          close: () => {
            view.closed = true;
          },
          focus: () => {
            view.focuses += 1;
          },
          findInPage: (term, { findNext, forward }) => {
            view.finds.push(`${term} ${findNext} ${forward}`);

            return view.finds.length;
          },
          stopFindInPage: (keepSelection) => {
            view.finds.push(`stop ${keepSelection}`);
          },
          setZoomFactor: (factor) => view.zooms.push(factor),
          audible: () => alive(view.audible),
          moveTo: ({ hostId }) => {
            view.host = hostId;
          },
        };
      },
    },
    apps,
    tabApps: tabApps ?? (() => APPS),
    appOpening:
      appOpening ??
      (() => ({ openAppsInMeru: true, appsInDefaultBrowser: [] })),
    signInOrigins: SIGN_IN_ORIGINS,
    landingOrigins: LANDING_ORIGINS,
    background: true,
    systemBrowser: {
      open: (url) => {
        opened.push(url);

        return Promise.resolve();
      },
    },
    network: {
      onOnline: (listener) => {
        online = listener;

        return () => false;
      },
    },
    senders,
    state: profiles.get,
    frame: () => ({ sidebar, trialFooter }),
    platform,
    openTab: profiles.openTab,
    selectTab: profiles.selectTab,
    showLinksTab: (key) => showLinksTab(key),
    closeTab: profiles.closeTab,
    newId: () => {
      ids += 1;

      return `new-${ids}`;
    },
    storeMailbox: (profileId, delegatedAccountId) => {
      mailboxes.push([profileId, delegatedAccountId]);

      return Promise.resolve();
    },
    addProfile: () => {
      profilesAdded += 1;

      return Promise.resolve();
    },
    handleKey: () => false,
    handleWindowKey: () => false,
    onWheelZoom: noop,
    onWindowNavigated: noop,
    preloadFor: (app) =>
      app === "gmail" ? "/app/preload-gmail.cjs" : undefined,
    prepareSession: (partition) => {
      prepared.push([partition, views.length]);
    },
    updatePages: profiles.updatePages,
    onFocus: () => {
      focusEvents.push("front");
    },
    onOwnWindowFocus: (key) => {
      focusEvents.push(`window ${tabKey(key)}`);
    },
    onMoved: (key) => {
      windowEvents.push(`moved ${tabKey(key)}`);
    },
    onStrayFocus: () => {
      focusEvents.push("stray");
    },
    onFront: () => {
      fronts += 1;
    },
    onPageChange: (key) => {
      pageChanges.push(key);
    },
    onLoaded: (key, page) => {
      loads.push({ key, page });
    },
    onPageGone: (key) => {
      gone.push(key);
    },
    onNavigated: () => false,
    onFound: (key, result) => {
      found.push({ key, result });
    },
    log: recordInto(logs, { profiles: () => profiles.get().profiles }),
  });

  // The real shower, over the views, telling what it reveals and closes.
  const showings: string[] = [];
  const showLinksTab = createTabShower({
    state: profiles.get,
    showOwnWindow: (key) => showings.push(`window ${tabKey(key)}`),
    selectTab: tabs.select,
    selectProfile: profiles.select,
    closeInbox: () => showings.push("covering closed"),
    revealMainWindow: () => showings.push("main revealed"),
    log: recordInto(logs, { profiles: () => profiles.get().profiles }),
  });

  tabs.reconcile(profiles.get());
  profiles.onChange(tabs.reconcile);

  const viewOf = (partition: string, index = 0) =>
    views.filter((view) => view.partition === partition && !view.closed)[index];

  await vi.advanceTimersByTimeAsync(0);

  return {
    profiles,
    tabs,
    views,
    opened,
    saves,
    logs,
    mailboxes,
    prepared,
    senders,
    viewOf,
    live: () =>
      views
        .filter((view) => !view.closed)
        .map((view) => [view.partition, view.loaded.at(-1), view.visible]),
    emit: (view: FakeView | undefined, event: ContentViewEvent) => {
      if (view && event.kind === "navigated") {
        view.committed = event.url;
      }

      view?.options.onEvent(event);
    },
    goOnline: () => online?.(),
    ownWindows,
    windowEvents,
    shown: showings,
    resizeOwnWindow: (key: TabKey) => ownWindowResize?.(key),
    destroyMain: () => {
      mainDestroyed = true;
    },
    fronts: () => fronts,
    profilesAdded: () => profilesAdded,
    pageChanges,
    loads,
    gone,
    focusEvents,
    found,
    setSidebar: (next: SidebarState) => {
      sidebar = next;
      tabs.relayout();
    },
    setTrialFooter: (shown: boolean) => {
      trialFooter = shown;
      tabs.relayout();
    },
    resizeTo: (next: Size) => {
      size = next;
      resize?.();
    },
  };
};

/** The lines logged as the event `name`. */
const linesOf = (window: Awaited<ReturnType<typeof setup>>, name: string) =>
  window.logs.filter((line) => line.startsWith(`${name} `));

/** A link to a Calendar page, and how a plain click asks for it. */
const EVENT = "https://calendar.google.com/calendar/r/eventedit/1";
const PLAIN = { disposition: "foreground-tab", features: "" } as const;

/**
 * Profile a: Gmail selected, c1 its Calendar links tab, c2 another
 * Calendar tab; b with a Calendar links tab of its own.
 */
const marked = (c1: Record<string, unknown> = {}): State => ({
  version: 1,
  profiles: [
    {
      ...newProfile("a", "Default"),
      tabs: [
        gmailTab(),
        {
          id: "c1",
          app: "calendar",
          url: CALENDAR,
          title: "Week",
          opensLinks: true,
          ...c1,
        },
        { id: "c2", app: "calendar", url: CALENDAR, title: "Day" },
      ],
    },
    {
      ...newProfile("b", "Profile 2"),
      tabs: [
        gmailTab(),
        {
          id: "bc",
          app: "calendar",
          url: CALENDAR,
          title: "",
          opensLinks: true,
        },
      ],
    },
  ],
  selectedProfileId: "a",
});

type Window = Awaited<ReturnType<typeof setup>>;

const ids = (window: Window, index = 0) => {
  const profile = window.profiles.get().profiles[index];

  return (
    profile && [knownTabs(profile).map((tab) => tab.id), profile.selectedTabId]
  );
};

/** The open view of profile a's tab `tabId`. */
const viewOfTab = (window: Window, tabId: string) =>
  window.views.find((view) => {
    const identity = window.senders.identify(view.webContentsId);

    return (
      !view.closed &&
      identity !== undefined &&
      "tabId" in identity &&
      identity.profileId === "a" &&
      identity.tabId === tabId
    );
  });

describe(createTabViews, () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("logs a load Electron rejects by its code alone, never the URL its message quotes", async () => {
    const search = "/r/search?q=(Ada),Lovelace's+appointment";
    const window = await setup({
      loadsReject: true,
      state: {
        ...initial,
        profiles: [
          {
            ...newProfile("a", "Default"),
            selectedTabId: "c1",
            tabs: [
              gmailTab(),
              {
                id: "c1",
                app: "calendar",
                url: `${CALENDAR}${search}`,
                title: "",
              },
            ],
          },
        ],
      },
    });

    await vi.advanceTimersByTimeAsync(0);

    expect(window.views.at(-1)?.loaded).toStrictEqual([`${CALENDAR}${search}`]);
    expect(
      window.logs.filter((line) => line.startsWith("tab-load-rejected"))
    ).toStrictEqual([
      'tab-load-rejected tab="profile 1 tab 1 gmail" code=ERR_FAILED',
      'tab-load-rejected tab="profile 1 tab 2 calendar" code=ERR_FAILED',
    ]);
  });

  it("creates only the selected tab's view at first, loading Gmail at its home beside the strip", async () => {
    const window = await setup();

    expect(window.live()).toStrictEqual([["persist:a", GMAIL, true]]);
    expect(window.prepared).toStrictEqual([["persist:a", 0]]);
    expect(window.views[0]?.bounds).toStrictEqual([
      { x: 224, y: 40, width: 1048, height: 752 },
    ]);
    expect(
      window.tabs.status({ profileId: "a", tabId: "gmail" })
    ).toStrictEqual({ kind: "loading" });
    expect(window.tabs.status({ profileId: "a", tabId: "c1" })).toStrictEqual({
      kind: "unloaded",
    });
  });

  it("opens the next profile's Open at Launch tabs only once the selected profile's have loaded", async () => {
    const window = await setup();

    expect(window.viewOf("persist:b")).toBeUndefined();

    window.emit(window.viewOf("persist:a"), { kind: "loaded" });
    await vi.advanceTimersByTimeAsync(0);

    expect([
      window.live(),
      window.tabs.status({ profileId: "b", tabId: "gmail" }),
    ]).toStrictEqual([
      [
        ["persist:a", GMAIL, true],
        ["persist:b", GMAIL, false],
      ],
      { kind: "loading" },
    ]);
  });

  it("opens the next profile's Open at Launch tabs once the selected profile's turn is up, though its page is still loading", async () => {
    const window = await setup();

    await vi.advanceTimersByTimeAsync(LAUNCH_TURN_MS - 1);

    expect(window.viewOf("persist:b")).toBeUndefined();

    // The cap, then the next turn's plan, a timer of 0 that fires 1ms on.
    await vi.advanceTimersByTimeAsync(2);

    expect([
      window.tabs.status({ profileId: "a", tabId: "gmail" }),
      window.tabs.status({ profileId: "b", tabId: "gmail" }),
    ]).toStrictEqual([{ kind: "loading" }, { kind: "loading" }]);
  });

  it("answers the front tab's history and load, moves only the front view, and tells of every load", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");
    let changes = 0;

    window.tabs.onChange(() => {
      changes += 1;
    });

    if (gmail) {
      gmail.navigation = {
        canGoBack: true,
        canGoForward: false,
        loading: true,
      };
    }

    window.emit(gmail, { kind: "load-started" });
    window.emit(gmail, { kind: "load-stopped" });
    window.emit(gmail, {
      kind: "navigated",
      url: `${GMAIL}/#sent`,
      inPage: true,
    });

    expect(changes).toBe(3);
    expect(window.tabs.navigation()).toStrictEqual({
      canGoBack: true,
      canGoForward: false,
      loading: true,
    });

    window.tabs.goBack();
    window.tabs.goForward();
    window.tabs.stopFront();
    await window.profiles.selectTab({ profileId: "a", tabId: "c1" });
    window.tabs.goBack();

    expect(gmail?.moves).toStrictEqual(["back", "forward", "stop"]);
    expect(window.viewOf("persist:a", 1)?.moves).toStrictEqual(["back"]);
  });

  it("keeps the mailbox the Gmail tab's page lands on in a new document, and no other tab's or a move within the page", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");
    const delegated = "https://mail.google.com/mail/u/0/d/abc";

    window.emit(gmail, { kind: "navigated", url: `${delegated}/#inbox` });
    window.emit(gmail, {
      kind: "navigated",
      url: "https://mail.google.com/mail/u/0/#inbox",
      inPage: true,
    });
    window.emit(gmail, {
      kind: "navigated",
      url: "https://accounts.google.com/ServiceLogin",
    });
    window.emit(gmail, {
      kind: "navigated",
      url: "https://mail.google.com/mail/u/0/#inbox/abc",
    });
    await window.profiles.selectTab({ profileId: "a", tabId: "c1" });
    window.emit(window.viewOf("persist:a", 1), {
      kind: "navigated",
      url: delegated,
    });

    expect(window.mailboxes).toStrictEqual([
      ["a", "abc"],
      ["a", undefined],
    ]);
  });

  it("opens each view at its app's factor in its profile, sets it again at each new document from the app its URL belongs to, and names the front page's app and profile as what zooms", async () => {
    const zoomed: State = {
      ...initial,
      profiles: initial.profiles.map((profile) =>
        profile.id === "a"
          ? { ...profile, zoom: { calendar: 1.25, docs: 2 } }
          : profile
      ),
    };
    const window = await setup({ state: zoomed });
    const gmail = window.viewOf("persist:a");

    await window.profiles.selectTab({ profileId: "a", tabId: "c1" });

    const calendar = window.viewOf("persist:a", 1);

    window.emit(calendar, { kind: "navigated", url: CALENDAR });
    window.emit(calendar, {
      kind: "navigated",
      url: `${CALENDAR}#later`,
      inPage: true,
    });
    window.emit(calendar, {
      kind: "navigated",
      url: "https://docs.google.com/spreadsheets/d/1",
    });

    expect(window.tabs.zoomTarget()).toStrictEqual({
      profileId: "a",
      appId: "sheets",
    });

    window.emit(calendar, { kind: "navigated", url: "https://example.com/" });

    expect([gmail?.zooms, calendar?.zooms]).toStrictEqual([
      [1],
      [1.25, 1.25, 2, 1.25],
    ]);
    expect([
      window.tabs.zoomTarget(),
      window.tabs.zoomTarget({ profileId: "a", tabId: "gmail" }),
      window.tabs.zoomTarget({ profileId: "b", tabId: "gmail" }),
    ]).toStrictEqual([
      { profileId: "a", appId: "calendar" },
      { profileId: "a", appId: "gmail" },
      undefined,
    ]);
  });

  it("opens a window a page opens at its profile's Gmail factor while it shows Gmail, and at 100% elsewhere, whichever tab opened it", async () => {
    const zoomed: State = {
      ...initial,
      profiles: initial.profiles.map((profile) =>
        profile.id === "a"
          ? { ...profile, zoom: { gmail: 1.25, calendar: 2 } }
          : profile
      ),
    };
    const window = await setup({ state: zoomed });

    await window.profiles.selectTab({ profileId: "a", tabId: "c1" });

    const { childZoomFactor } = window.viewOf("persist:a", 1)?.options ?? {};

    expect([
      childZoomFactor?.(`${GMAIL}/popout?ver=1`),
      childZoomFactor?.(CALENDAR),
      childZoomFactor?.("https://accounts.google.com/signin"),
      childZoomFactor?.("about:blank"),
      window.tabs.windowZoom("b", `${GMAIL}/popout?ver=1`),
    ]).toStrictEqual([1.25, 1, 1, 1, 1]);
  });

  it("sets each page of the profile to its app's factor as stored now, leaving the other profiles' pages", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");

    await window.profiles.selectTab({ profileId: "a", tabId: "c1" });
    await window.profiles.setZoom("a", "calendar", "in");
    await window.profiles.setZoom("b", "gmail", "in");
    window.tabs.applyZoom("a");

    expect([gmail?.zooms, window.viewOf("persist:a", 1)?.zooms]).toStrictEqual([
      [1, 1],
      [1, 1.1],
    ]);
  });

  it("names nothing to zoom while the front tab sleeps, and wakes it at its app's factor", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };

    await window.profiles.selectTab(calendar);
    window.tabs.sleep(calendar);

    expect(window.tabs.zoomTarget()).toBeUndefined();

    await window.profiles.setZoom("a", "calendar", "in");
    window.tabs.applyZoom("a");
    await window.tabs.select(calendar);

    expect(window.viewOf("persist:a", 1)?.zooms).toStrictEqual([1.1]);
  });

  it("searches a tab's page, tells of its answers, and offers only a front page that shows to search", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");
    const key = { profileId: "a", tabId: "gmail" };

    const offered = window.tabs.findable();
    const id = window.tabs.findInPage(key, "apple", {
      findNext: true,
      forward: false,
    });

    window.tabs.stopFindInPage(key, true);
    gmail?.options.onFound({ requestId: 1, ordinal: 1, matches: 3 });

    expect([offered, id, gmail?.finds, window.found]).toStrictEqual([
      key,
      1,
      ["apple true false", "stop true"],
      [{ key, result: { requestId: 1, ordinal: 1, matches: 3 } }],
    ]);

    window.tabs.sleep(key);

    expect(window.tabs.findable()).toBeUndefined();
  });

  it("gives Gmail's view Gmail's preload and another app's view none", async () => {
    const window = await setup();

    await window.profiles.selectTab({ profileId: "a", tabId: "c1" });

    expect(window.views.map((view) => view.options.preload)).toStrictEqual([
      "/app/preload-gmail.cjs",
      undefined,
    ]);
  });

  it("gives each window a page opens Meru's icon on Linux, beside main's bundle, and none on macOS or Windows", async () => {
    const icons = await Promise.all(
      (["linux", "darwin", "win32"] as const).map(async (platform) => {
        const window = await setup({ platform });

        return window.views[0]?.options.windowIcon;
      })
    );

    expect(icons).toStrictEqual([
      path.join(import.meta.dirname, WINDOW_ICON),
      undefined,
      undefined,
    ]);
  });

  it("mutes Calendar's view, whose page Meru sounds for, and no other app's, also once woken from sleep", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };

    await window.profiles.selectTab(calendar);
    await vi.advanceTimersByTimeAsync(60_000);
    window.tabs.sleepAllButGmail("a");
    window.tabs.reloadProfile("a");

    expect(
      window.views
        .filter((view) => view.partition === "persist:a")
        .map((view) => [view.closed, view.options.muted])
    ).toStrictEqual([
      [false, false],
      [true, true],
      [false, true],
    ]);
  });

  it("lets the views of Docs and Sheets paste through the Edit menu, and a window one opens on its own app's page, and nothing else", async () => {
    const [profile, other] = initial.profiles;

    if (!profile || !other) {
      throw new Error("The state has no profiles");
    }

    const window = await setup({
      state: {
        ...initial,
        profiles: [
          {
            ...profile,
            tabs: [
              ...profile.tabs,
              {
                id: "d1",
                app: "docs",
                url: "https://docs.google.com/document/d/1/edit",
                title: "Notes",
              },
              {
                id: "s1",
                app: "sheets",
                url: "https://docs.google.com/spreadsheets/d/1/edit",
                title: "Budget",
              },
            ],
          },
          other,
        ],
      },
    });

    await window.profiles.selectTab({ profileId: "a", tabId: "c1" });
    await window.profiles.selectTab({ profileId: "a", tabId: "d1" });
    await window.profiles.selectTab({ profileId: "a", tabId: "s1" });

    expect(
      window.views.map((view) => view.options.deprecatedPaste)
    ).toStrictEqual([false, false, true, true]);

    const [, calendar, docs] = window.views;
    const children = [
      "https://docs.google.com/document/d/2/edit",
      "https://docs.google.com/spreadsheets/d/2/edit",
      "https://accounts.google.com/signin",
      "https://docs.usercontent.google.com/pdf",
      "https://example.com/",
    ];

    expect(
      children.map((url) => docs?.options.childPastes?.(url))
    ).toStrictEqual([true, false, false, false, false]);
    expect(
      children.map((url) => calendar?.options.childPastes?.(url))
    ).toStrictEqual([false, false, false, false, false]);
  });

  it("registers each view's webContents with its profile and tab", async () => {
    const window = await setup();

    expect(window.senders.identify(11)).toStrictEqual({
      role: "content-view",
      profileId: "a",
      tabId: "gmail",
    });
  });

  it("loads a restored tab where it was when first selected, hides the other and keeps it loaded", async () => {
    const window = await setup();

    await window.profiles.selectTab({ profileId: "a", tabId: "c1" });
    await window.profiles.selectTab({ profileId: "a", tabId: "gmail" });

    expect(window.live()).toStrictEqual([
      ["persist:a", GMAIL, true],
      ["persist:a", CALENDAR, false],
    ]);
    expect(window.views.map((view) => view.loaded.length)).toStrictEqual([
      1, 1,
    ]);
  });

  it("tells when another tab comes to the front, its listeners too, and focuses only the front tab's view while it shows", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };
    let changes = 0;

    expect(window.fronts()).toBe(1);

    await window.profiles.selectTab(calendar);
    await window.profiles.select("b");
    window.tabs.onChange(() => {
      changes += 1;
    });
    // Its views made already, only the front moves.
    await window.profiles.select("a");

    expect([window.fronts(), changes]).toStrictEqual([4, 1]);
    window.tabs.focuser()?.();
    window.tabs.focuser()?.();

    expect(
      window.views.map((view) => [view.partition, view.focuses])
    ).toStrictEqual([
      ["persist:a", 0],
      ["persist:a", 2],
      ["persist:b", 0],
    ]);

    window.emit(window.viewOf("persist:a", 1), REFUSED);

    expect(window.tabs.focuser()).toBeUndefined();
  });

  it("selects a pane's tab when the person presses on its page, but not when its page takes focus, as one can as it first loads, telling of that focus as taken unasked and focusing no view itself", async () => {
    const [profile, other] = initial.profiles as [
      State["profiles"][number],
      State["profiles"][number],
    ];
    const window = await setup({
      state: {
        ...initial,
        profiles: [
          {
            ...profile,
            splits: [
              {
                root: {
                  direction: "row",
                  children: [
                    { size: 0.5, pane: "gmail" },
                    { size: 0.5, pane: "c1" },
                  ],
                },
              },
            ],
          },
          other,
        ],
      },
    });
    const selected = () => window.profiles.get().profiles[0]?.selectedTabId;
    const gmail = window.viewOf("persist:a", 0);
    const calendar = window.viewOf("persist:a", 1);

    gmail?.options.onFocus();
    calendar?.options.onFocus();
    await vi.advanceTimersByTimeAsync(0);

    // Focus alone selects nothing, and no view is focused here: main gives
    // focus back once the window may take it.
    const afterFocus = [
      selected(),
      gmail?.focuses,
      calendar?.focuses,
      [...window.focusEvents],
    ];

    calendar?.options.onPointerDown();
    await vi.advanceTimersByTimeAsync(0);

    expect([afterFocus, selected()]).toStrictEqual([
      ["gmail", 0, 0, ["front", "stray"]],
      "c1",
    ]);
  });

  it("tells of focus a hidden tab's page takes as taken unasked, never as the front page's, as on Windows one can as it first loads", async () => {
    const window = await setup();

    await window.profiles.selectTab({ profileId: "a", tabId: "c1" });
    await window.profiles.selectTab({ profileId: "a", tabId: "gmail" });
    const calendar = window.viewOf("persist:a", 1);
    const hidden = calendar?.visible;

    calendar?.options.onFocus();
    window.viewOf("persist:a", 0)?.options.onFocus();

    expect([hidden, [...window.focusEvents]]).toStrictEqual([
      false,
      ["stray", "front"],
    ]);
  });

  it("moves a tab's view to its own window and back without reloading it, Gmail's coming to the front meanwhile", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };

    await window.profiles.selectTab(calendar);
    const view = window.viewOf("persist:a", 1);

    await window.profiles.moveToOwnWindow(calendar);
    const away = [
      view?.host,
      view?.bounds.at(-1),
      view?.visible,
      window.tabs.windowTabs(),
      window.viewOf("persist:a", 0)?.visible,
    ];

    await window.profiles.moveToMainWindow(calendar, true);

    expect([
      away,
      [view?.host, view?.visible, view?.loaded.length, view?.reloads],
      window.tabs.windowTabs(),
      window.windowEvents,
    ]).toStrictEqual([
      [2, { x: 8, y: 40, width: 984, height: 652 }, true, [calendar], true],
      [MAIN_HOST, true, 1, 0],
      [],
      ["open a/c1", "moved a/c1", "moved a/c1", "close a/c1"],
    ]);
  });

  it("loads a tab moved out before it ever loaded in its window, and closes the window with the tab", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };

    await window.profiles.moveToOwnWindow(calendar);
    const view = window.viewOf("persist:a", 1);
    const opened = [view?.host, view?.loaded, view?.visible];

    await window.profiles.closeTab(calendar);

    expect([opened, view?.closed, window.windowEvents]).toStrictEqual([
      [2, [CALENDAR], true],
      true,
      ["open a/c1", "moved a/c1", "close a/c1"],
    ]);
  });

  it("tells of focus on a page in its own window as that window's, never selecting it, and places it again when its window resizes", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };

    await window.profiles.moveToOwnWindow(calendar);
    const view = window.viewOf("persist:a", 1);
    const placed = view?.bounds.length ?? 0;

    view?.options.onFocus();
    view?.options.onPointerDown();
    await vi.advanceTimersByTimeAsync(0);
    window.resizeOwnWindow(calendar);
    window.tabs.ownWindowFocuser(calendar)?.();

    expect([
      window.focusEvents,
      window.profiles.get().profiles[0]?.selectedTabId,
      (view?.bounds.length ?? 0) > placed,
      view?.focuses,
    ]).toStrictEqual([["window a/c1"], "gmail", true, 1]);
  });

  it("throws nothing and places nothing once the main window is gone, as Meru quits", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };

    await window.profiles.moveToOwnWindow(calendar);
    window.destroyMain();
    window.resizeTo({ width: 900, height: 600 });

    await expect(
      window.profiles.moveToMainWindow(calendar, false)
    ).resolves.toBeTruthy();
    expect(window.windowEvents).toStrictEqual(["open a/c1", "moved a/c1"]);
  });

  it("answers no page for any tab once the main window is gone, as Meru quits, so the menu refreshed as a page is forgotten reads none", async () => {
    const window = await setup();
    const gmail = { profileId: "a", tabId: "gmail" };

    expect(window.tabs.page(gmail)).toBeDefined();

    window.destroyMain();

    expect([
      window.tabs.navigation(),
      window.tabs.navigation(gmail),
      window.tabs.page(gmail),
      window.tabs.audible(gmail),
      window.tabs.findable(),
      window.tabs.focuser(),
    ]).toStrictEqual([null, null, undefined, false, undefined, undefined]);
  });

  it("puts a pinned tab in its own window to sleep with its window closed, and wakes it there at the page it kept", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };
    const elsewhere = `${CALENDAR}?day=2`;

    await window.profiles.setPinned(calendar, true);
    await window.profiles.moveToOwnWindow(calendar);
    // Never opened, it has no page to move until shown, as Move to New Window does.
    const moved = window.tabs.inWindow(calendar);

    window.tabs.wakeInWindow(calendar);
    const view = window.viewOf("persist:a", 1);

    window.emit(view, { kind: "navigated", url: elsewhere });
    window.tabs.sleep(calendar);
    const asleep = [
      view?.closed,
      window.tabs.windowTabs(),
      window.tabs.inWindow(calendar),
      window.tabs.hasPage(calendar),
    ];

    window.tabs.reconcile(window.profiles.get());
    const stillAsleep = window.tabs.hasPage(calendar);

    window.tabs.wakeInWindow(calendar);
    const woken = window.viewOf("persist:a", 1);
    const stored = window.profiles
      .get()
      .profiles[0]?.tabs.find((each) => "id" in each && each.id === "c1");

    expect({
      moved,
      first: view?.loaded,
      asleep,
      stillAsleep,
      woken: [woken?.host, woken?.loaded, window.tabs.inWindow(calendar)],
      events: window.windowEvents,
      stored: [
        stored && "pinned" in stored && stored.pinned,
        stored && "ownWindow" in stored && stored.ownWindow,
      ],
      selected: window.profiles.get().profiles[0]?.selectedTabId,
    }).toStrictEqual({
      moved: false,
      first: [CALENDAR],
      asleep: [true, [], false, false],
      stillAsleep: false,
      woken: [3, [elsewhere], true],
      events: [
        "open a/c1",
        "moved a/c1",
        "close a/c1",
        "open a/c1",
        "moved a/c1",
      ],
      stored: [true, true],
      selected: "gmail",
    });
  });

  it("never puts an unpinned tab in its own window to sleep, and wakes no tab into a window but a pinned one there", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };
    const gmail = { profileId: "a", tabId: "gmail" };

    await window.profiles.moveToOwnWindow(calendar);
    const view = window.viewOf("persist:a", 1);

    window.tabs.sleep(calendar);
    window.tabs.sleep(gmail);
    window.tabs.wakeInWindow(gmail);

    expect([
      view?.closed,
      window.tabs.inWindow(calendar),
      window.tabs.hasPage(gmail),
      window.windowEvents,
    ]).toStrictEqual([false, true, false, ["open a/c1", "moved a/c1"]]);
  });

  it("closes a sleeping profile's own windows, the tab back in the main window with its view closed", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };

    await window.profiles.moveToOwnWindow(calendar);
    const view = window.viewOf("persist:a", 1);

    await window.profiles.select("b");
    await window.profiles.sleep("a");

    expect([
      view?.closed,
      window.windowEvents,
      window.profiles
        .get()
        .profiles[0]?.tabs.some((each) => "ownWindow" in each),
    ]).toStrictEqual([true, ["open a/c1", "moved a/c1", "close a/c1"], false]);
  });

  it("finds the page shown under a point in a window, never a hidden profile's, a crashed one's or one in another window", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };
    const gmailA = window.viewOf("persist:a");
    const bounds = gmailA?.bounds.at(-1) as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    const middle = {
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2,
    };
    const shownAt = (windowId: number, point = middle) =>
      window.tabs.pageAt(windowId, point)?.key.profileId;

    const first = window.tabs.pageAt(MAIN_HOST, middle);
    const outside = window.tabs.pageAt(MAIN_HOST, {
      x: bounds.x - 1,
      y: middle.y,
    });

    await window.profiles.select("b");
    const otherProfile = shownAt(MAIN_HOST);

    window.emit(window.viewOf("persist:b"), {
      kind: "crashed",
      reason: "killed",
    });
    const crashed = shownAt(MAIN_HOST);

    await window.profiles.select("a");
    await window.profiles.moveToOwnWindow(calendar);
    // The own window's page covers the same point of its own window.
    const own = window.tabs.pageAt(2, middle)?.key;
    const mainOverOwn = window.tabs.pageAt(MAIN_HOST, middle)?.key;

    expect([
      first,
      outside,
      otherProfile,
      crashed,
      own,
      mainOverOwn,
    ]).toStrictEqual([
      {
        key: { profileId: "a", tabId: "gmail" },
        id: gmailA?.webContentsId,
        bounds,
      },
      undefined,
      "b",
      undefined,
      calendar,
      { profileId: "a", tabId: "gmail" },
    ]);
  });

  it("names the tab whose page a web contents is, and none for another", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");

    expect([
      window.tabs.tabOfPage(gmail?.webContentsId ?? -1),
      window.tabs.tabOfPage(-1),
    ]).toStrictEqual([{ profileId: "a", tabId: "gmail" }, undefined]);
  });

  it("gives another profile's selected tab a view of its session when that profile is selected", async () => {
    const window = await setup();

    await window.profiles.select("b");

    expect(window.live()).toStrictEqual([
      ["persist:a", GMAIL, false],
      ["persist:b", GMAIL, true],
    ]);
  });

  it("hides a tab whose load failed, retries after a second, then two, and at once when the network returns", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");

    window.emit(gmail, REFUSED);

    expect(gmail?.visible).toBeFalsy();
    expect(
      window.tabs.status({ profileId: "a", tabId: "gmail" })
    ).toMatchObject({
      kind: "failed",
      reason: { name: "ERR_CONNECTION_REFUSED" },
    });

    const timeline: [string, number, boolean | undefined][] = [];
    const sample = (moment: string) =>
      timeline.push([moment, gmail?.loaded.length ?? 0, gmail?.visible]);

    await vi.advanceTimersByTimeAsync(999);
    sample("999ms");
    await vi.advanceTimersByTimeAsync(1);
    // Retrying keeps the view hidden, so the shell keeps saying why.
    sample("1s");
    window.emit(gmail, REFUSED);
    await vi.advanceTimersByTimeAsync(1999);
    sample("2s less 1ms later");
    window.goOnline();
    sample("online");
    window.emit(gmail, { kind: "loaded" });
    // The retry the network's return overtook never comes.
    await vi.advanceTimersByTimeAsync(60_000);
    sample("loaded, a minute on");

    expect(timeline).toStrictEqual([
      ["999ms", 1, false],
      ["1s", 2, false],
      ["2s less 1ms later", 2, false],
      ["online", 3, false],
      ["loaded, a minute on", 3, true],
    ]);
  });

  it("retries a failed tab at once when asked", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");

    window.emit(gmail, REFUSED);
    window.tabs.retry({ profileId: "a", tabId: "gmail" });

    expect(gmail?.loaded).toStrictEqual([GMAIL, GMAIL]);
  });

  // Electron emits `did-fail-load` inside `loadURL` for a load it refuses at
  // once, so the failure reaches the machine before the load's call returns.
  it("backs off from a failure told inside the load's own call, the first load's and a retry's", async () => {
    let failing = 2;
    const window = await setup({
      whileLoading: (options) => {
        if (options.partition === "persist:a" && failing > 0) {
          failing -= 1;
          options.onEvent(REFUSED);
        }
      },
    });
    const gmail = window.viewOf("persist:a");
    const key = { profileId: "a", tabId: "gmail" };
    const timeline: [string, number, unknown][] = [];
    const sample = (moment: string) => {
      const status = window.tabs.status(key);

      timeline.push([
        moment,
        gmail?.loaded.length ?? 0,
        status?.kind === "failed"
          ? `failed ${status.attempt} ${status.retrying}`
          : status?.kind,
      ]);
    };

    sample("launch");
    await vi.advanceTimersByTimeAsync(1000);
    sample("1s");
    await vi.advanceTimersByTimeAsync(1999);
    sample("2s less 1ms later");
    await vi.advanceTimersByTimeAsync(1);
    sample("2s later");
    window.emit(gmail, { kind: "loaded" });
    sample("loaded");

    expect([timeline, gmail?.visible]).toStrictEqual([
      [
        ["launch", 1, "failed 0 false"],
        ["1s", 2, "failed 1 false"],
        ["2s less 1ms later", 2, "failed 1 false"],
        ["2s later", 3, "failed 1 true"],
        ["loaded", 3, "live"],
      ],
      true,
    ]);
  });

  it("tells of a tab's page that failed to load or whose renderer went, and of no page that loaded", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");

    window.emit(gmail, { kind: "loaded" });
    window.emit(gmail, REFUSED);
    window.emit(gmail, { kind: "crashed", reason: "oom" });

    expect(window.gone).toStrictEqual([
      { profileId: "a", tabId: "gmail" },
      { profileId: "a", tabId: "gmail" },
    ]);
  });

  it("hides a crashed tab and reloads it when asked", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");

    window.emit(gmail, { kind: "loaded" });
    window.emit(gmail, { kind: "crashed", reason: "killed" });

    expect(gmail?.visible).toBeFalsy();
    expect(
      window.tabs.status({ profileId: "a", tabId: "gmail" })
    ).toStrictEqual({ kind: "crashed", reason: "killed" });

    window.tabs.retry({ profileId: "a", tabId: "gmail" });

    expect(gmail?.loaded).toHaveLength(2);
    expect(gmail?.visible).toBeTruthy();
  });

  it("reloads a tab that crashed in the background when it is selected", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");

    await window.profiles.selectTab({ profileId: "a", tabId: "c1" });
    window.emit(gmail, { kind: "crashed", reason: "oom" });
    expect(gmail?.loaded).toHaveLength(1);

    await window.profiles.selectTab({ profileId: "a", tabId: "gmail" });

    expect(gmail?.loaded).toHaveLength(2);
  });

  describe("background throttling", () => {
    it("loads every tab's view unthrottled and throttles it once, when its first load ends live, not on a later reload", async () => {
      const window = await setup();
      const gmail = window.viewOf("persist:a");

      expect(gmail?.throttling).toStrictEqual([]);

      window.emit(gmail, { kind: "loaded" });
      window.tabs.reload({ profileId: "a", tabId: "gmail" });
      window.emit(gmail, { kind: "loaded" });
      await window.tabs.select({ profileId: "a", tabId: "c1" });
      const calendar = window.viewOf("persist:a", 1);

      expect([
        gmail?.options.backgroundThrottling,
        calendar?.options.backgroundThrottling,
        gmail?.reloads,
        gmail?.throttling,
        calendar?.throttling,
      ]).toStrictEqual([false, false, 1, [true], []]);
    });

    it("throttles a view whose first load failed before its retries, and not again when a retry goes live", async () => {
      const window = await setup();
      const gmail = window.viewOf("persist:a");

      window.emit(gmail, REFUSED);

      expect(gmail?.throttling).toStrictEqual([true]);

      await vi.advanceTimersByTimeAsync(1000);
      window.emit(gmail, REFUSED);
      window.goOnline();
      window.emit(gmail, { kind: "loaded" });

      expect([gmail?.loaded.length, gmail?.throttling]).toStrictEqual([
        3,
        [true],
      ]);
    });

    it("throttles a view whose page crashed during its first load", async () => {
      const window = await setup();
      const gmail = window.viewOf("persist:a");

      window.emit(gmail, { kind: "crashed", reason: "oom" });

      expect(gmail?.throttling).toStrictEqual([true]);
    });

    it("closes a view put to sleep while loading with throttling still off, and its woken view starts unthrottled again", async () => {
      const window = await setup();

      await window.tabs.select({ profileId: "a", tabId: "c1" });
      const calendar = window.viewOf("persist:a", 1);

      window.tabs.sleep({ profileId: "a", tabId: "c1" });
      await window.tabs.select({ profileId: "a", tabId: "c1" });
      const woken = window.views.at(-1);

      expect([
        calendar?.closed,
        calendar?.throttling,
        woken === calendar,
        woken?.options.backgroundThrottling,
        woken?.throttling,
      ]).toStrictEqual([true, [], false, false, []]);
    });

    it("creates the next profile's Open at Launch view, opened hidden in its launch turn, unthrottled", async () => {
      const window = await setup();

      window.emit(window.viewOf("persist:a"), { kind: "loaded" });
      await vi.advanceTimersByTimeAsync(0);
      const other = window.viewOf("persist:b");

      expect([
        other?.visible,
        other?.options.backgroundThrottling,
        other?.throttling,
      ]).toStrictEqual([false, false, []]);

      window.emit(other, { kind: "loaded" });

      expect(other?.throttling).toStrictEqual([true]);
    });
  });

  it("sends a link to another Google app to the system browser while the run may open Gmail's tab alone, and still opens Gmail's own pop-out", async () => {
    const window = await setup({ tabApps: () => entitledApps(APPS, false) });
    const gmail = window.viewOf("persist:a");
    const link = "https://drive.google.com/file/d/1";

    expect([
      gmail?.options.onWindowOpen(link),
      gmail?.options.onWindowOpen(`${GMAIL}/u/0/?view=cm`),
    ]).toStrictEqual(["deny", "allow"]);
    await vi.advanceTimersByTimeAsync(0);

    const [tabs] = window.profiles.get().profiles;

    expect([
      window.opened,
      tabs && knownTabs(tabs).map((tab) => tab.id),
    ]).toStrictEqual([[link], ["gmail", "c1"]]);
  });

  it("reads Tabs & Google Apps at each link, so a change applies to the next one and closes no tab it opened", async () => {
    let opening = { openAppsInMeru: false, appsInDefaultBrowser: [] };
    const window = await setup({ appOpening: () => opening });
    const gmail = window.viewOf("persist:a");
    const link = "https://drive.google.com/file/d/1";
    const other = "https://drive.google.com/file/d/2";

    gmail?.options.onWindowOpen(link);
    await vi.advanceTimersByTimeAsync(0);
    opening = { openAppsInMeru: true, appsInDefaultBrowser: [] };
    gmail?.options.onWindowOpen(link);
    await vi.advanceTimersByTimeAsync(0);
    opening = { openAppsInMeru: false, appsInDefaultBrowser: [] };
    gmail?.options.onWindowOpen(other);
    await vi.advanceTimersByTimeAsync(0);

    const [tabs] = window.profiles.get().profiles;

    expect([
      window.opened,
      tabs && knownTabs(tabs).map((tab) => tab.id),
    ]).toStrictEqual([
      [link, other],
      ["gmail", "c1", "new-1"],
    ]);
  });

  it("reads Tabs & Google Apps for the profile of the tab a link is opened from", async () => {
    const asked: string[] = [];
    const window = await setup({
      appOpening: (profileId) => {
        asked.push(profileId);

        return { openAppsInMeru: profileId !== "b", appsInDefaultBrowser: [] };
      },
    });
    const link = "https://drive.google.com/file/d/1";

    await window.profiles.select("b");
    window.viewOf("persist:b")?.options.onWindowOpen(link);
    await vi.advanceTimersByTimeAsync(0);
    window.viewOf("persist:a")?.options.onWindowOpen(link);
    await vi.advanceTimersByTimeAsync(0);

    const [home, work] = window.profiles.get().profiles;

    expect([
      asked,
      window.opened,
      home && knownTabs(home).map((tab) => tab.id),
      work && knownTabs(work).map((tab) => tab.id),
    ]).toStrictEqual([["b", "a"], [link], ["gmail", "c1", "new-1"], ["gmail"]]);
  });

  it("opens a claimed link as a tab in the same session, selected, loading the link", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");
    const link = "https://drive.google.com/file/d/1";

    expect(gmail?.options.onWindowOpen(link)).toBe("deny");
    await vi.advanceTimersByTimeAsync(0);

    const [tabs] = window.profiles.get().profiles;

    expect(tabs && knownTabs(tabs).map((tab) => tab.id)).toStrictEqual([
      "gmail",
      "c1",
      "new-1",
    ]);
    expect(tabs?.selectedTabId).toBe("new-1");
    expect(window.live()).toStrictEqual([
      ["persist:a", GMAIL, false],
      ["persist:a", link, true],
    ]);
    expect(window.opened).toStrictEqual([]);
  });

  it("opens a tab in the background with its view made and loading at once, hidden, while Gmail stays in front, and shows it as loaded once selected", async () => {
    const window = await setup();
    const drive = APPS.find((app) => app.id === "drive") as App;
    const link = "https://drive.google.com/drive/my-drive";
    const gmail = window.viewOf("persist:a");

    await window.tabs.open(
      "a",
      drive,
      link,
      undefined,
      undefined,
      "background"
    );

    const [profile] = window.profiles.get().profiles;
    const opened = { profileId: "a", tabId: "new-1" };
    const view = window.viewOf("persist:a", 1);

    expect([
      profile && knownTabs(profile).map((tab) => tab.id),
      profile?.selectedTabId,
      window.live(),
      window.tabs.status(opened),
      view?.options.backgroundThrottling,
      gmail?.focuses,
    ]).toStrictEqual([
      ["gmail", "c1", "new-1"],
      "gmail",
      [
        ["persist:a", GMAIL, true],
        ["persist:a", link, false],
      ],
      { kind: "loading" },
      false,
      0,
    ]);

    window.emit(view, { kind: "loaded" });
    await window.tabs.select(opened);

    expect([window.live(), view?.loaded]).toStrictEqual([
      [
        ["persist:a", GMAIL, false],
        ["persist:a", link, true],
      ],
      [link],
    ]);
  });

  it("sends a single-instance app's tab with no page a link in the background, loading it at once, hidden and unselected, whether never loaded or asleep", async () => {
    const window = await setup({
      state: {
        ...initial,
        profiles: [
          {
            ...newProfile("a", "Default"),
            tabs: [
              {
                ...gmailTab(),
                url: `${GMAIL}/#inbox/kept`,
                openAtLaunch: false,
              },
              { id: "c1", app: "calendar", url: CALENDAR, title: "Week" },
            ],
            selectedTabId: "c1",
          },
        ],
      },
    });
    const gmailApp = APPS.find((app) => app.id === "gmail") as App;
    const gmail = { profileId: "a", tabId: "gmail" };
    const first = `${GMAIL}/#inbox/abc`;
    const second = `${GMAIL}/#inbox/def`;

    await window.tabs.open(
      "a",
      gmailApp,
      first,
      undefined,
      undefined,
      "background"
    );

    const neverLoaded = [
      window.profiles.get().profiles[0]?.selectedTabId,
      window.live(),
    ];

    window.tabs.sleep(gmail);
    await window.tabs.open(
      "a",
      gmailApp,
      second,
      undefined,
      undefined,
      "background"
    );

    expect([
      neverLoaded,
      window.profiles.get().profiles[0]?.selectedTabId,
      window.live(),
    ]).toStrictEqual([
      [
        "c1",
        [
          ["persist:a", CALENDAR, true],
          ["persist:a", first, false],
        ],
      ],
      "c1",
      [
        ["persist:a", CALENDAR, true],
        ["persist:a", second, false],
      ],
    ]);
  });

  it("starts a tab asked for in a window of its own there, loading, the main window's front kept", async () => {
    const window = await setup();
    const drive = APPS.find((app) => app.id === "drive") as App;
    const link = "https://drive.google.com/drive/my-drive";

    await window.tabs.open("a", drive, link, undefined, undefined, "window");

    expect([
      window.profiles.get().profiles[0]?.selectedTabId,
      window.windowEvents,
      window.viewOf("persist:a", 1)?.host,
      window.viewOf("persist:a", 1)?.loaded,
      window.tabs.status({ profileId: "a", tabId: "new-1" }),
    ]).toStrictEqual([
      "gmail",
      ["open a/new-1", "moved a/new-1"],
      2,
      [link],
      { kind: "loading" },
    ]);
  });

  it("lets Gmail's own pop-outs open as windows", async () => {
    const window = await setup();
    const { onWindowOpen } = window.viewOf("persist:a")?.options ?? {};

    expect(
      [`${GMAIL}/popout?ver=1`, `${GMAIL}/?view=lg`].map((url) =>
        onWindowOpen?.(url)
      )
    ).toStrictEqual(["allow", "allow"]);
    expect(window.opened).toStrictEqual([]);
  });

  it("has the page download a Chat attachment, and opens the PDF viewer as a window unless asked for behind the page", async () => {
    const window = await setup();
    const { onWindowOpen } = window.viewOf("persist:a")?.options ?? {};
    const viewer =
      "https://1a2b-apps-viewer.googleusercontent.com/viewer/secure/pdf/1";

    expect([
      onWindowOpen?.("https://chat.google.com/u/0/api/get_attachment_url?x=1"),
      onWindowOpen?.(viewer),
      onWindowOpen?.(viewer, { disposition: "foreground-tab", features: "" }),
      onWindowOpen?.(viewer, { disposition: "new-window", features: "" }),
      onWindowOpen?.(viewer, { disposition: "background-tab", features: "" }),
    ]).toStrictEqual(["download", "allow", "allow", "allow", "deny"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(window.opened).toStrictEqual([viewer]);
  });

  it("logs each window a page asks for by how it asked and the request read from it, never the URL", async () => {
    const window = await setup();
    const { onWindowOpen } = window.viewOf("persist:a")?.options ?? {};

    onWindowOpen?.(CALENDAR, { disposition: "new-window", features: "" });
    onWindowOpen?.(`${GMAIL}/popout?ver=1`, {
      disposition: "new-window",
      features: "width=600,height=400",
    });
    onWindowOpen?.(CALENDAR, { disposition: "background-tab", features: "" });
    await vi.advanceTimersByTimeAsync(0);

    expect(linesOf(window, "window-open-asked")).toStrictEqual([
      "window-open-asked disposition=new-window features=none request=window",
      "window-open-asked disposition=new-window features=some request=plain",
      "window-open-asked disposition=background-tab features=none request=background",
    ]);
  });

  it("closes a tab a link opened whose page started a download before it showed anything, selecting the tab of that link again", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");

    gmail?.options.onWindowOpen("https://drive.google.com/uc?export=download");
    await vi.advanceTimersByTimeAsync(0);

    const opened = window.viewOf("persist:a", 1);

    expect(window.profiles.get().profiles[0]?.selectedTabId).toBe("new-1");
    window.tabs.closeIfOnlyDownloading(opened?.webContentsId ?? 0);
    await vi.advanceTimersByTimeAsync(0);

    const [profile] = window.profiles.get().profiles;

    expect([
      profile && knownTabs(profile).map((tab) => tab.id),
      profile?.selectedTabId,
      window.logs.filter((line) => line.startsWith("download-")),
    ]).toStrictEqual([["gmail", "c1"], "gmail", ["download-tab-closed"]]);
  });

  it("closes a download-only tab without Reopen Closed Tab hearing of it", async () => {
    const window = await setup();
    const told: string[] = [];

    window.profiles.onClosed((_profileId, removed) => {
      told.push(...removed.map(({ tab }) => tab.id));
    });
    window
      .viewOf("persist:a")
      ?.options.onWindowOpen("https://drive.google.com/uc?export=download");
    await vi.advanceTimersByTimeAsync(0);
    window.tabs.closeIfOnlyDownloading(
      window.viewOf("persist:a", 1)?.webContentsId ?? 0
    );
    await vi.advanceTimersByTimeAsync(0);
    await window.profiles.closeTab({ profileId: "a", tabId: "c1" });

    expect(told).toStrictEqual(["c1"]);
  });

  it("loads a reopened tab's page where it was, though its app would restore its home, and leaves nothing waiting when the tab is refused", async () => {
    const window = await setup();
    const sent = `${GMAIL}/#sent`;

    await window.profiles.setPinned({ profileId: "a", tabId: "gmail" }, false);
    await window.profiles.closeTab({ profileId: "a", tabId: "gmail" });
    await window.tabs.reopen(
      { profileId: "a", tabId: "refused" },
      CALENDAR,
      () => Promise.resolve(false)
    );
    await window.tabs.reopen({ profileId: "a", tabId: "gmail" }, sent, () =>
      window.profiles.reopen(
        "a",
        { app: "gmail", url: sent, title: "", index: 0 },
        "gmail"
      )
    );
    await vi.advanceTimersByTimeAsync(0);

    expect([
      window
        .live()
        .filter(
          ([partition, url]) =>
            partition === "persist:a" && String(url).startsWith(GMAIL)
        ),
      window.tabs.pendingUrl({ profileId: "a", tabId: "refused" }),
    ]).toStrictEqual([[["persist:a", sent, true]], undefined]);
  });

  it("tells the URL a sleeping tab's next load takes", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };
    const day = "https://calendar.google.com/calendar/r/day";

    await window.profiles.selectTab(calendar);
    window.emit(window.viewOf("persist:a", 1), {
      kind: "navigated",
      url: day,
      inPage: false,
    });
    window.tabs.sleep(calendar);
    await vi.advanceTimersByTimeAsync(0);

    expect(window.tabs.pendingUrl(calendar)).toBe(day);
  });

  it("leaves the selection where it is when a download-only tab closes after another was selected", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");

    gmail?.options.onWindowOpen("https://drive.google.com/uc?export=download");
    await vi.advanceTimersByTimeAsync(0);

    const opened = window.viewOf("persist:a", 1);

    await window.profiles.selectTab({ profileId: "a", tabId: "c1" });
    window.tabs.closeIfOnlyDownloading(opened?.webContentsId ?? 0);
    await vi.advanceTimersByTimeAsync(0);

    const [profile] = window.profiles.get().profiles;

    expect([
      profile && knownTabs(profile).map((tab) => tab.id),
      profile?.selectedTabId,
    ]).toStrictEqual([["gmail", "c1"], "c1"]);
  });

  it("keeps a tab whose page showed before it downloaded, and one no link opened", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");

    gmail?.options.onWindowOpen("https://drive.google.com/file/d/1");
    await vi.advanceTimersByTimeAsync(0);

    const opened = window.viewOf("persist:a", 1);

    window.emit(opened, {
      kind: "navigated",
      url: "https://drive.google.com/file/d/1",
      inPage: false,
    });
    window.tabs.closeIfOnlyDownloading(opened?.webContentsId ?? 0);
    window.tabs.closeIfOnlyDownloading(gmail?.webContentsId ?? 0);
    await vi.advanceTimersByTimeAsync(0);

    const [profile] = window.profiles.get().profiles;

    expect(profile && knownTabs(profile).map((tab) => tab.id)).toStrictEqual([
      "gmail",
      "c1",
      "new-1",
    ]);
  });

  it("sends Gmail's tab to a Gmail link another tab opens", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");
    const link = `${GMAIL}/#inbox/abc`;

    window.emit(gmail, { kind: "loaded" });
    await window.profiles.selectTab({ profileId: "a", tabId: "c1" });

    const calendar = window.viewOf("persist:a", 1);

    expect(calendar?.options.onWindowOpen(link)).toBe("deny");
    await vi.advanceTimersByTimeAsync(0);

    expect(window.profiles.get().profiles[0]?.selectedTabId).toBe("gmail");
    expect(gmail?.loaded).toStrictEqual([GMAIL, link]);
    expect(gmail?.visible).toBeTruthy();
  });

  it("opens a Gmail link in an unloaded Gmail tab with one load, of the link", async () => {
    const window = await setup({
      state: {
        ...initial,
        profiles: [
          {
            ...newProfile("a", "Default"),
            tabs: [
              {
                ...gmailTab(),
                url: `${GMAIL}/#inbox/kept`,
                openAtLaunch: false,
              },
              { id: "c1", app: "calendar", url: CALENDAR, title: "Week" },
            ],
            selectedTabId: "c1",
          },
        ],
      },
    });
    const link = `${GMAIL}/#inbox/abc`;

    // Calendar is in front, and Gmail, off at launch, has no view yet.
    expect(window.live()).toStrictEqual([["persist:a", CALENDAR, true]]);

    window.viewOf("persist:a")?.options.onWindowOpen(link);
    await vi.advanceTimersByTimeAsync(0);

    expect(window.viewOf("persist:a", 1)?.loaded).toStrictEqual([link]);
  });

  it("opens a Gmail link where Gmail was closed as Gmail's tab again, loading the link once", async () => {
    const window = await setup({
      state: {
        ...initial,
        profiles: [
          {
            ...newProfile("a", "Default"),
            tabs: [{ id: "c1", app: "calendar", url: CALENDAR, title: "Week" }],
            selectedTabId: "c1",
          },
        ],
      },
    });
    const link = `${GMAIL}/#inbox/abc`;

    window.viewOf("persist:a")?.options.onWindowOpen(link);
    await vi.advanceTimersByTimeAsync(0);

    expect([
      window.profiles.get().profiles[0]?.selectedTabId,
      window.viewOf("persist:a", 1)?.loaded,
    ]).toStrictEqual(["gmail", [link]]);
  });

  it("opens sign-in as a child window, other links in the system browser, and refuses the rest", async () => {
    const window = await setup();
    const { onWindowOpen } = window.views[0]?.options ?? {};

    expect(
      [
        "https://accounts.google.com/signin",
        "https://example.com/",
        "https://www.google.com/url?q=https://example.com/a",
        "file:///etc/passwd",
      ].map((url) => onWindowOpen?.(url))
    ).toStrictEqual(["allow", "deny", "deny", "deny"]);
    expect(window.opened).toStrictEqual([
      "https://example.com/",
      "https://example.com/a",
    ]);
    expect(
      window.logs.filter((line) => line.startsWith("window-"))
    ).toStrictEqual(["window-open-refused url=file:"]);
  });

  it("answers adding a Google account with a new profile, opening no window", async () => {
    const window = await setup();
    const { onWindowOpen } = window.views[0]?.options ?? {};

    expect(
      onWindowOpen?.("https://accounts.google.com/AddSession?continue=x")
    ).toBe("deny");
    await vi.advanceTimersByTimeAsync(0);

    expect(window.profilesAdded()).toBe(1);
    expect(window.opened).toStrictEqual([]);
  });

  it("adds one profile for a burst of requests to add an account, and another a second after", async () => {
    const window = await setup();
    const { onWindowOpen } = window.views[0]?.options ?? {};
    const addSession = "https://accounts.google.com/AddSession?continue=x";

    for (let n = 0; n < 4; n += 1) {
      onWindowOpen?.(addSession);
    }

    await vi.advanceTimersByTimeAsync(999);
    onWindowOpen?.(addSession);
    expect(window.profilesAdded()).toBe(1);

    await vi.advanceTimersByTimeAsync(1);
    onWindowOpen?.(addSession);
    await vi.advanceTimersByTimeAsync(0);

    expect(window.profilesAdded()).toBe(2);
    expect(window.logs.filter((line) => line.startsWith("add-"))).toStrictEqual(
      Array.from({ length: 4 }, () => "add-account-dropped reason=repeated")
    );
  });

  it("lets a clipped message's frame load its print view once, sends a link clicked in it to the default browser with no tab, window or profile, and lets every other frame go anywhere", async () => {
    const window = await setup();
    const [view] = window.views;

    if (view) {
      view.committed = `${GMAIL}/#inbox/t1`;
    }

    const go = (url: string, byFrame = false, name = "meru-clipped-1") =>
      view?.options.onFrameNavigation?.({
        name,
        frameId: 7,
        url,
        byFrame,
        redirect: false,
      });
    const print = `${GMAIL}/?ui=2&ik=1&view=lg&permmsgid=msg-a:r1`;
    const links = [
      "https://docs.google.com/document/d/1/edit",
      "https://accounts.google.com/AddSession",
      `${GMAIL}/?view=cm&fs=1`,
      print,
    ];

    expect([
      go(print),
      ...[...links, "file:///etc/passwd"].map((url) => go(url, true)),
      go("https://example.com/", true, "gmail-widget"),
    ]).toStrictEqual(["allow", ...links.map(() => "deny"), "deny", "allow"]);
    await vi.advanceTimersByTimeAsync(0);

    expect(window.opened).toStrictEqual(links);
    expect([window.views.length, window.profilesAdded()]).toStrictEqual([1, 0]);
  });

  it("keeps a window a page opened on its app and sign-in, routing anywhere else as a link", async () => {
    const window = await setup();
    const { onChildNavigation } = window.views[0]?.options ?? {};

    expect(
      [
        `${GMAIL}/popout?ver=1`,
        "https://accounts.google.com/signin",
        "https://example.com/",
        "https://www.google.com/url?q=https://example.com/b",
        `${"javascript"}:alert(1)`,
        "https://drive.google.com/file/d/1",
      ].map((url) => onChildNavigation?.(url))
    ).toStrictEqual(["allow", "allow", "deny", "deny", "deny", "deny"]);
    await vi.advanceTimersByTimeAsync(0);

    expect(window.opened).toStrictEqual([
      "https://example.com/",
      "https://example.com/b",
    ]);
    expect(window.profiles.get().profiles[0]?.selectedTabId).toBe("new-1");
    expect(
      window.logs.filter((line) => line.startsWith("window-"))
    ).toStrictEqual([
      'window-open-kept url="another site"',
      // Google's redirector, whose own host is Meru's to name.
      "window-open-kept url=www.google.com",
      "window-open-kept url=javascript:",
      "window-open-kept url=drive.google.com",
    ]);
  });

  it("closes a closed tab's view and drops its pending retry", async () => {
    const window = await setup();

    await window.profiles.selectTab({ profileId: "a", tabId: "c1" });

    const calendar = window.viewOf("persist:a", 1);

    window.emit(calendar, REFUSED);
    await window.profiles.closeTab({ profileId: "a", tabId: "c1" });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(calendar?.closed).toBeTruthy();
    expect(calendar?.loaded).toHaveLength(1);
    // The next profile's Gmail, its turn come with the minute.
    expect(window.live()).toStrictEqual([
      ["persist:a", GMAIL, true],
      ["persist:b", GMAIL, false],
    ]);
  });

  it("leaves no front, telling of it, and nothing to focus once the last tab closes", async () => {
    const window = await setup();
    const gmail = { profileId: "a", tabId: "gmail" };

    await window.profiles.closeTab({ profileId: "a", tabId: "c1" });
    await window.profiles.setPinned(gmail, false);
    await window.profiles.closeTab(gmail);

    expect([
      window.live(),
      window.fronts(),
      window.tabs.focuser(),
      window.tabs.navigation(),
    ]).toStrictEqual([[], 2, undefined, null]);
  });

  it("closes the views of every tab of a removed profile", async () => {
    const window = await setup();

    await window.profiles.select("b");
    await window.profiles.remove("a");

    expect(window.live()).toStrictEqual([["persist:b", GMAIL, true]]);
  });

  it("keeps each tab's URL and title in state, written at most once a second", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");
    const before = window.saves.length;

    window.emit(gmail, {
      kind: "navigated",
      url: `${GMAIL}/#inbox`,
      inPage: true,
    });
    window.emit(gmail, { kind: "titled", title: "Inbox" });
    window.emit(gmail, {
      kind: "navigated",
      url: `${GMAIL}/#sent`,
      inPage: true,
    });
    window.emit(gmail, { kind: "titled", title: "Sent" });
    await vi.advanceTimersByTimeAsync(0);

    // The first change at once, the rest when the second is up.
    expect(window.saves.length - before).toBe(1);

    await vi.advanceTimersByTimeAsync(1000);

    expect(window.saves.length - before).toBe(2);
    expect(window.profiles.get().profiles[0]?.tabs[0]).toMatchObject({
      url: `${GMAIL}/#sent`,
      title: "Sent",
    });

    await vi.advanceTimersByTimeAsync(5000);
    expect(window.saves.length - before).toBe(2);
  });

  it("answers where a tab's page is and what it is called now, ahead of state, its title cleared by a new document and nothing with no view", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");
    const key = { profileId: "a", tabId: "gmail" };
    const page = () => window.tabs.page(key);
    const seen = [page()];

    window.emit(gmail, {
      kind: "navigated",
      url: `${GMAIL}/#inbox`,
      inPage: true,
    });
    window.emit(gmail, { kind: "titled", title: "Inbox" });
    seen.push(page());
    window.emit(gmail, { kind: "navigated", url: `${GMAIL}/next` });
    seen.push(page(), window.tabs.page({ profileId: "a", tabId: "none" }));

    expect(seen).toStrictEqual([
      { url: "", title: undefined },
      { url: `${GMAIL}/#inbox`, title: "Inbox" },
      { url: `${GMAIL}/next`, title: "" },
      undefined,
    ]);
  });

  it("tells of each load a tab's page finishes and each title it takes, but not an error page's", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");
    const key = { profileId: "a", tabId: "gmail" };

    window.emit(gmail, { kind: "loaded" });
    window.emit(gmail, { kind: "titled", title: "Inbox (2)" });
    window.emit(gmail, REFUSED);
    window.emit(gmail, { kind: "titled", title: "mail.google.com" });

    expect(window.pageChanges).toStrictEqual([key, key]);
  });

  it("hands each finished load the tab's own page to read, and no error page's", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");

    window.emit(gmail, { kind: "navigated", url: GMAIL });
    window.emit(gmail, { kind: "loaded" });
    window.emit(gmail, REFUSED);

    expect(window.loads.map(({ key }) => key)).toStrictEqual([
      { profileId: "a", tabId: "gmail" },
    ]);
    await expect(window.loads[0]?.page.evaluate("1")).resolves.toBe(
      "persist:a"
    );
    expect(window.loads[0]?.page.url()).toBe(GMAIL);
  });

  it("keeps no URL or title of the page shown while a tab failed or crashed", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");
    const before = window.profiles.get().profiles[0]?.tabs[0];

    window.emit(gmail, REFUSED);
    window.emit(gmail, { kind: "titled", title: "mail.google.com" });
    window.emit(gmail, { kind: "crashed", reason: "killed" });
    window.emit(gmail, {
      kind: "navigated",
      url: "chrome-error://chromewebdata/",
    });
    await vi.advanceTimersByTimeAsync(5000);

    expect(window.profiles.get().profiles[0]?.tabs[0]).toStrictEqual(before);
  });

  it("moves every view, hidden ones too, when the content area resizes", async () => {
    const window = await setup();

    await window.profiles.selectTab({ profileId: "a", tabId: "c1" });
    window.resizeTo({ width: 900, height: 600 });

    for (const view of window.views) {
      expect(view.bounds.at(-1)).toStrictEqual({
        x: 224,
        y: 40,
        width: 668,
        height: 552,
      });
    }
  });

  it("puts a profile's pages but Gmail's to sleep, then loads its pages again and its front tab woken, leaving another profile's alone", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };

    await window.profiles.selectTab(calendar);
    await vi.advanceTimersByTimeAsync(60_000);

    const gmail = window.viewOf("persist:a");
    const first = window.viewOf("persist:a", 1);
    const other = window.viewOf("persist:b");

    window.tabs.sleepAllButGmail("a");

    const asleep = [gmail?.closed, first?.closed, window.live()];

    window.tabs.reloadProfile("a");

    expect([
      asleep,
      gmail?.reloads,
      other?.reloads,
      window.live(),
    ]).toStrictEqual([
      [
        false,
        true,
        [
          ["persist:a", GMAIL, false],
          ["persist:b", GMAIL, false],
        ],
      ],
      1,
      0,
      [
        ["persist:a", GMAIL, false],
        ["persist:b", GMAIL, false],
        ["persist:a", CALENDAR, true],
      ],
    ]);
  });

  it("gives both panes of a split their pages again after putting all but Gmail's to sleep", async () => {
    const [profile, other] = initial.profiles as [
      State["profiles"][number],
      State["profiles"][number],
    ];
    const window = await setup({
      state: {
        ...initial,
        profiles: [
          {
            ...profile,
            splits: [
              {
                root: {
                  direction: "row",
                  children: [
                    { size: 0.5, pane: "gmail" },
                    { size: 0.5, pane: "c1" },
                  ],
                },
              },
            ],
          },
          other,
        ],
      },
    });

    // Gmail in front, so the calendar is only the pane beside it.
    await window.profiles.selectTab({ profileId: "a", tabId: "gmail" });
    window.tabs.sleepAllButGmail("a");

    const asleep = window
      .live()
      .filter(([partition]) => partition === "persist:a");

    window.tabs.reloadProfile("a");

    expect([
      asleep,
      window.live().filter(([partition]) => partition === "persist:a"),
    ]).toStrictEqual([
      [["persist:a", GMAIL, true]],
      [
        ["persist:a", GMAIL, true],
        ["persist:a", CALENDAR, true],
      ],
    ]);
  });

  it("keeps the page of a tab in its own window through putting a profile's pages to sleep, and reloads it after", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };

    await window.profiles.selectTab(calendar);

    const view = window.viewOf("persist:a", 1);

    await window.profiles.moveToOwnWindow(calendar);
    window.tabs.sleepAllButGmail("a");

    const kept = [view?.closed, window.tabs.windowTabs()];

    window.tabs.reloadProfile("a");

    expect([kept, view?.reloads]).toStrictEqual([[false, [calendar]], 1]);
  });

  it("puts a background tab to sleep, closing its view and any retry, and loads it where it was when it is selected", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };
    const elsewhere = `${CALENDAR}?day=2`;

    await window.profiles.selectTab(calendar);

    const first = window.viewOf("persist:a", 1);

    window.emit(first, { kind: "navigated", url: elsewhere });
    window.emit(first, REFUSED);
    await window.profiles.selectTab({ profileId: "a", tabId: "gmail" });
    window.tabs.sleep(calendar);
    await vi.advanceTimersByTimeAsync(60_000);

    expect([first?.closed, first?.loaded]).toStrictEqual([true, [CALENDAR]]);
    expect(window.tabs.status(calendar)).toStrictEqual({ kind: "unloaded" });
    // The next profile's Gmail, its turn come with the minute.
    expect(window.live()).toStrictEqual([
      ["persist:a", GMAIL, true],
      ["persist:b", GMAIL, false],
    ]);

    await window.tabs.select(calendar);

    expect(window.live()).toStrictEqual([
      ["persist:a", GMAIL, false],
      ["persist:b", GMAIL, false],
      ["persist:a", elsewhere, true],
    ]);
  });

  it("says whether a tab's page plays sound, and that one put to sleep, with no page, does not", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };

    await window.profiles.selectTab(calendar);

    const page = window.viewOf("persist:a", 1);

    if (page) {
      page.audible = true;
    }

    await window.profiles.selectTab({ profileId: "a", tabId: "gmail" });

    const playing = window.tabs.audible(calendar);

    window.tabs.sleep(calendar);

    expect([playing, window.tabs.audible(calendar)]).toStrictEqual([
      true,
      false,
    ]);
  });

  it("keeps the front tab put to sleep in front with no page, and loads it again when woken, Gmail at its inbox", async () => {
    const window = await setup();
    const gmail = { profileId: "a", tabId: "gmail" };
    const view = window.viewOf("persist:a");

    window.emit(view, { kind: "loaded" });
    window.emit(view, { kind: "navigated", url: `${GMAIL}/#inbox/later` });
    window.tabs.sleep(gmail);

    expect([
      view?.closed,
      window.live(),
      window.fronts(),
      window.tabs.focuser(),
      window.tabs.navigation(),
      window.tabs.status(gmail),
    ]).toStrictEqual([true, [], 2, undefined, null, { kind: "unloaded" }]);

    // Selecting what is selected already, as a click on it does, wakes it.
    await window.tabs.select(gmail);

    // Gmail done loading, the next profile's Open at Launch Gmail opened.
    expect([window.live(), window.fronts()]).toStrictEqual([
      [
        ["persist:a", GMAIL, true],
        ["persist:b", GMAIL, false],
      ],
      3,
    ]);
    expect(window.tabs.focuser()).toBeDefined();
  });

  it("tells of no change while a tab it loads still reads unloaded", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };
    const seen: string[] = [];

    window.tabs.onChange(() => {
      seen.push(window.tabs.status(calendar).kind);
    });
    await window.profiles.selectTab(calendar);

    expect(seen.length).toBeGreaterThan(0);
    expect(seen).not.toContain("unloaded");
  });

  it("wakes a tab where its page was, even before that was written to state", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };
    const later = `${CALENDAR}?day=3`;

    await window.profiles.selectTab(calendar);

    const view = window.viewOf("persist:a", 1);

    window.emit(view, { kind: "loaded" });
    window.emit(view, { kind: "navigated", url: `${CALENDAR}?day=2` });
    window.emit(view, { kind: "navigated", url: later });
    window.tabs.sleep(calendar);

    // Written at once, not when the page writer's second is up.
    await vi.advanceTimersByTimeAsync(0);

    expect(window.profiles.get().profiles[0]?.tabs[1]).toMatchObject({
      url: later,
    });

    window.tabs.reloadFront();

    expect(window.viewOf("persist:a", 1)?.loaded).toStrictEqual([later]);
  });

  it("writes the pages' last URL and title when asked, before the page writer's second is up", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");
    const later = `${GMAIL}/#sent`;

    window.emit(gmail, { kind: "loaded" });
    window.emit(gmail, { kind: "navigated", url: `${GMAIL}/#inbox` });
    window.emit(gmail, { kind: "navigated", url: later });
    window.emit(gmail, { kind: "titled", title: "Sent" });
    window.tabs.writePages();
    await vi.advanceTimersByTimeAsync(0);

    expect(window.saves.at(-1)?.profiles[0]?.tabs[0]).toMatchObject({
      url: later,
      title: "Sent",
    });
  });

  it("wakes a tab put to sleep while it loaded a link at the link, before its page committed any URL", async () => {
    const window = await setup();
    const link = `${CALENDAR}?day=5`;
    const calendarApp = APPS.find((app) => app.id === "calendar");

    if (calendarApp) {
      await window.tabs.open("a", calendarApp, link);
    }

    const opened = window.profiles.get().profiles[0]?.selectedTabId ?? "";

    window.tabs.sleep({ profileId: "a", tabId: opened });
    window.tabs.reloadFront();

    expect(window.live()).toStrictEqual([
      ["persist:a", GMAIL, false],
      ["persist:a", link, true],
    ]);
  });

  it("wakes a loaded tab sent a link and put to sleep before the link committed at the link", async () => {
    const window = await setup();
    const gmail = { profileId: "a", tabId: "gmail" };
    const view = window.viewOf("persist:a");
    const link = `${GMAIL}/#inbox/abc`;
    const gmailApp = APPS.find((app) => app.id === "gmail");

    window.emit(view, { kind: "navigated", url: GMAIL });
    window.emit(view, { kind: "loaded" });

    if (gmailApp) {
      await window.tabs.open("a", gmailApp, link);
    }

    expect(view?.loaded).toStrictEqual([GMAIL, link]);

    window.tabs.sleep(gmail);
    window.tabs.reloadFront();

    expect(window.viewOf("persist:a")?.loaded).toStrictEqual([link]);
  });

  it("forgets where a tab put to sleep was to wake when it is closed asleep", async () => {
    const window = await setup();
    const gmail = { profileId: "a", tabId: "gmail" };
    const link = `${GMAIL}/#inbox/abc`;
    const gmailApp = APPS.find((app) => app.id === "gmail");

    if (!gmailApp) {
      throw new Error("The registry has no Gmail");
    }

    // Asleep before the link committed, so it would wake at the link.
    await window.tabs.open("a", gmailApp, link);
    window.tabs.sleep(gmail);
    await window.profiles.setPinned(gmail, false);
    await window.profiles.closeTab(gmail);
    await window.profiles.openTab("a", gmailApp, GMAIL, "gmail");

    expect(window.viewOf("persist:a", 1)?.loaded).toStrictEqual([GMAIL]);
  });

  it("wakes the sleeping front tab by Reload, and selects and wakes a background one by its Reload", async () => {
    const window = await setup();
    const gmail = { profileId: "a", tabId: "gmail" };
    const calendar = { profileId: "a", tabId: "c1" };

    window.tabs.sleep(gmail);
    window.tabs.reloadFront();

    // Gmail put to sleep is no longer loading, so the next profile's opened.
    expect(window.live()).toStrictEqual([
      ["persist:a", GMAIL, true],
      ["persist:b", GMAIL, false],
    ]);

    await window.tabs.reload(calendar);

    expect([
      window.profiles.get().profiles[0]?.selectedTabId,
      window.live(),
    ]).toStrictEqual([
      "c1",
      [
        ["persist:a", GMAIL, false],
        ["persist:b", GMAIL, false],
        ["persist:a", CALENDAR, true],
      ],
    ]);
  });

  it("wakes the sleeping front tab on a link opened in it, loading the link once", async () => {
    const window = await setup();
    const gmail = { profileId: "a", tabId: "gmail" };
    const link = `${GMAIL}/#inbox/abc`;
    const gmailApp = APPS.find((app) => app.id === "gmail");

    window.tabs.sleep(gmail);

    if (gmailApp) {
      await window.tabs.open("a", gmailApp, link);
    }

    expect(window.live()).toStrictEqual([
      ["persist:a", link, true],
      ["persist:b", GMAIL, false],
    ]);
    expect(window.viewOf("persist:a")?.loaded).toStrictEqual([link]);
  });

  it("wakes a sleeping tab when another profile's selection brings it to the front again", async () => {
    const window = await setup();
    const gmail = { profileId: "a", tabId: "gmail" };

    window.tabs.sleep(gmail);
    await window.profiles.select("b");
    await window.profiles.select("a");

    expect(window.live()).toStrictEqual([
      ["persist:b", GMAIL, false],
      ["persist:a", GMAIL, true],
    ]);
  });

  it("puts a background profile to sleep, every view of it gone and its place kept, and wakes it at its first selection's tabs", async () => {
    const window = await setup();
    const calendar = { profileId: "a", tabId: "c1" };
    const later = `${CALENDAR}?day=4`;

    await window.profiles.selectTab(calendar);

    const view = window.viewOf("persist:a", 1);

    window.emit(view, { kind: "navigated", url: later });
    window.emit(view, { kind: "loaded" });
    await window.profiles.select("b");
    await window.profiles.sleep("a");

    expect(window.live()).toStrictEqual([["persist:b", GMAIL, true]]);
    expect(window.tabs.status(calendar)).toStrictEqual({ kind: "unloaded" });

    // Calendar, selected, loads where it was, and Gmail opens at launch again.
    await window.profiles.select("a");

    expect(window.live()).toStrictEqual([
      ["persist:b", GMAIL, false],
      ["persist:a", GMAIL, false],
      ["persist:a", later, true],
    ]);
  });

  it("keeps the only profile awake, its views in place, when asked to put it to sleep", async () => {
    const window = await setup({
      state: { ...initial, profiles: initial.profiles.slice(0, 1) },
    });

    await window.profiles.sleep("a");

    expect(window.live()).toStrictEqual([["persist:a", GMAIL, true]]);
  });

  it("loads a profile stored asleep while selected, which reads as awake, and nothing of one stored asleep in the background, even after the selection moves", async () => {
    const window = await setup({
      state: {
        ...initial,
        profiles: initial.profiles.map((profile) => ({
          ...profile,
          asleep: true,
        })),
      },
    });

    expect(window.live()).toStrictEqual([["persist:a", GMAIL, true]]);

    // Its key goes as the selection moves, so it stays awake.
    await window.profiles.select("b");

    expect(window.live()).toStrictEqual([
      ["persist:a", GMAIL, false],
      ["persist:b", GMAIL, true],
    ]);
  });

  it("reloads the front tab's page where it is, and a failed one from its URL", async () => {
    const window = await setup();
    const gmail = window.viewOf("persist:a");

    window.emit(gmail, { kind: "loaded" });
    window.tabs.reloadFront();

    expect([gmail?.reloads, gmail?.loaded]).toStrictEqual([1, [GMAIL]]);
    expect(
      window.tabs.status({ profileId: "a", tabId: "gmail" })
    ).toStrictEqual({ kind: "loading" });

    window.emit(gmail, REFUSED);
    window.tabs.reloadFront();

    expect([gmail?.reloads, gmail?.loaded]).toStrictEqual([1, [GMAIL, GMAIL]]);
  });

  it("rounds every view's corners by 8px, and moves every view as the sidebar changes, loading nothing", async () => {
    const window = await setup();

    await window.profiles.selectTab({ profileId: "a", tabId: "c1" });

    expect(window.views.map((view) => view.radii.at(-1))).toStrictEqual([8, 8]);

    const loads = window.views.map((view) => view.loaded.length);

    window.setSidebar("hidden");

    for (const view of window.views) {
      expect(view.bounds.at(-1)).toStrictEqual({
        x: 8,
        y: 40,
        width: 1264,
        height: 752,
      });
    }

    expect(window.views.map((view) => view.loaded.length)).toStrictEqual(loads);
  });

  it("ends every view at the trial footer, with no inset toward it, and fills the room again once it goes", async () => {
    const window = await setup();

    window.setSidebar("hidden");
    window.setTrialFooter(true);

    expect(window.views.map((view) => view.bounds.at(-1))).toStrictEqual(
      window.views.map(() => ({ x: 8, y: 40, width: 1264, height: 720 }))
    );

    window.setTrialFooter(false);

    expect(window.views.map((view) => view.bounds.at(-1))).toStrictEqual(
      window.views.map(() => ({ x: 8, y: 40, width: 1264, height: 752 }))
    );
  });

  describe("a redirect of a tab's page to Google's landing page", () => {
    const LANDING = "https://www.google.com/gmail/about/";
    const GMAIL_SIGN_IN =
      "https://accounts.google.com/ServiceLogin?service=mail";
    const gmail = { profileId: "a", tabId: "gmail" };

    const redirect = (
      window: Awaited<ReturnType<typeof setup>>,
      url = LANDING,
      index = 0
    ) => window.viewOf("persist:a", index)?.options.onMainFrameRedirect?.(url);

    it("sends Gmail's tab to Gmail's sign-in, as the load it wakes at if put to sleep before that commits", async () => {
      const window = await setup();

      expect(redirect(window)).toBe(GMAIL_SIGN_IN);
      expect(linesOf(window, "sign-in-redirect")).toStrictEqual([
        'sign-in-redirect tab="profile 1 tab 1 gmail" host=www.google.com',
      ]);

      window.tabs.sleep(gmail);
      await window.tabs.select(gmail);

      expect(window.viewOf("persist:a")?.loaded).toStrictEqual([GMAIL_SIGN_IN]);
    });

    it("sends another app's tab to sign-in that comes back to the app's home", async () => {
      const window = await setup();

      await window.profiles.selectTab({ profileId: "a", tabId: "c1" });

      expect(
        redirect(window, "https://workspace.google.com/products/calendar/", 1)
      ).toBe(
        "https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fcalendar.google.com"
      );
    });

    it("logs no failure of the tab's own load that a redirect to sign-in replaced", async () => {
      const window = await setup({
        loadsReject: true,
        whileLoading: (options) => {
          options.onMainFrameRedirect?.(LANDING);
        },
      });

      expect([
        linesOf(window, "sign-in-redirect"),
        linesOf(window, "tab-load-rejected"),
      ]).toStrictEqual([
        ['sign-in-redirect tab="profile 1 tab 1 gmail" host=www.google.com'],
        [],
      ]);
    });

    it("lets a redirect anywhere else through, logging nothing", async () => {
      const window = await setup();

      expect([
        redirect(window, "https://accounts.google.com/ServiceLogin"),
        redirect(window, `${GMAIL}/#inbox`),
        redirect(window, "https://www.google.com/accounts/SetSID"),
      ]).toStrictEqual([undefined, undefined, undefined]);
      expect(linesOf(window, "sign-in-redirect")).toStrictEqual([]);
    });

    it("lets a redirect through while three were guarded in the last minute, guarding again once the oldest has left it", async () => {
      const window = await setup();
      const start = Date.now();
      const at = (seconds: number) => {
        vi.setSystemTime(start + seconds * 1000);

        return redirect(window);
      };

      expect([at(0), at(10), at(20)]).toStrictEqual([
        GMAIL_SIGN_IN,
        GMAIL_SIGN_IN,
        GMAIL_SIGN_IN,
      ]);
      expect([at(30), at(40)]).toStrictEqual([undefined, undefined]);
      expect(linesOf(window, "sign-in-redirect-loop")).toStrictEqual([
        'sign-in-redirect-loop tab="profile 1 tab 1 gmail"',
        'sign-in-redirect-loop tab="profile 1 tab 1 gmail"',
      ]);
      // Had the refused two counted, those at 30 and 40 s would still fill it.
      expect(at(60.001)).toBe(GMAIL_SIGN_IN);
      expect(linesOf(window, "sign-in-redirect")).toHaveLength(4);
    });

    it("starts a new view of the tab, after it slept, with none guarded", async () => {
      const window = await setup();

      expect([
        redirect(window),
        redirect(window),
        redirect(window),
      ]).toStrictEqual([GMAIL_SIGN_IN, GMAIL_SIGN_IN, GMAIL_SIGN_IN]);

      window.tabs.sleep(gmail);
      await window.tabs.select(gmail);

      expect([
        redirect(window),
        redirect(window),
        redirect(window),
      ]).toStrictEqual([GMAIL_SIGN_IN, GMAIL_SIGN_IN, GMAIL_SIGN_IN]);
      expect(redirect(window)).toBeUndefined();
    });

    it("leaves the tab of an app its registry does not have unguarded", async () => {
      const window = await setup({
        apps: APPS.filter((app) => app.id !== "calendar"),
      });

      await window.profiles.selectTab({ profileId: "a", tabId: "c1" });

      expect(window.viewOf("persist:a", 1)).toBeDefined();
      expect(redirect(window, LANDING, 1)).toBeUndefined();
    });
  });

  describe("a links tab", () => {
    it("loads a plain link to its app from another tab of the profile, selecting it with its profile and closing what covers the page, with no new tab", async () => {
      const window = await setup({ state: marked() });

      await window.profiles.select("b");
      window.viewOf("persist:a")?.options.onWindowOpen(EVENT, PLAIN);
      await vi.advanceTimersByTimeAsync(0);

      expect([
        ids(window),
        window.profiles.get().selectedProfileId,
        viewOfTab(window, "c1")?.loaded,
        window.shown,
        window.opened,
      ]).toStrictEqual([
        [["gmail", "c1", "c2"], "c1"],
        "a",
        [EVENT],
        ["covering closed", "main revealed"],
        [],
      ]);
    });

    it("takes a script's pop-up with window features, a plain request, and a link a child window follows out of its app", async () => {
      const window = await setup({ state: marked() });
      const gmail = window.viewOf("persist:a");
      const other = `${EVENT}?second`;

      gmail?.options.onWindowOpen(EVENT, {
        disposition: "new-window",
        features: "width=600,height=400",
      });
      await vi.advanceTimersByTimeAsync(0);
      await window.profiles.selectTab({ profileId: "a", tabId: "gmail" });
      gmail?.options.onChildNavigation(other);
      await vi.advanceTimersByTimeAsync(0);

      expect([ids(window), viewOfTab(window, "c1")?.loaded]).toStrictEqual([
        [["gmail", "c1", "c2"], "c1"],
        [EVENT, other],
      ]);
    });

    it("opens a middle or Cmd/Ctrl click as a background tab and a Shift+click as a tab in a window of its own, both new and last, never in the links tab", async () => {
      const window = await setup({ state: marked() });
      const gmail = window.viewOf("persist:a");

      gmail?.options.onWindowOpen(EVENT, {
        disposition: "background-tab",
        features: "",
      });
      await vi.advanceTimersByTimeAsync(0);
      gmail?.options.onWindowOpen(EVENT, {
        disposition: "new-window",
        features: "",
      });
      await vi.advanceTimersByTimeAsync(0);

      const [profile] = window.profiles.get().profiles;

      expect([
        ids(window),
        profile && knownTabs(profile).map((tab) => tab.ownWindow === true),
        viewOfTab(window, "c1")?.loaded,
        viewOfTab(window, "new-1")?.loaded,
        viewOfTab(window, "new-2")?.loaded,
        window.shown,
      ]).toStrictEqual([
        [["gmail", "c1", "c2", "new-1", "new-2"], "gmail"],
        [false, false, false, false, true],
        undefined,
        [EVENT],
        [EVENT],
        [],
      ]);
    });

    it("loads a link of its own page to its own app in itself", async () => {
      const window = await setup({ state: marked() });

      await window.profiles.selectTab({ profileId: "a", tabId: "c1" });
      viewOfTab(window, "c1")?.options.onWindowOpen(EVENT, PLAIN);
      await vi.advanceTimersByTimeAsync(0);

      expect([ids(window), viewOfTab(window, "c1")?.loaded]).toStrictEqual([
        [["gmail", "c1", "c2"], "c1"],
        [CALENDAR, EVENT],
      ]);
    });

    it("wakes asleep with the link, loading it once, not its stored page", async () => {
      const window = await setup({ state: marked() });
      const calendar = { profileId: "a", tabId: "c1" };

      await window.profiles.selectTab(calendar);
      window.tabs.sleep(calendar);
      await window.profiles.selectTab({ profileId: "a", tabId: "gmail" });
      window.viewOf("persist:a")?.options.onWindowOpen(EVENT, PLAIN);
      await vi.advanceTimersByTimeAsync(0);

      expect([ids(window), viewOfTab(window, "c1")?.loaded]).toStrictEqual([
        [["gmail", "c1", "c2"], "c1"],
        [EVENT],
      ]);
    });

    it("loads the link in its own window, brought forward, leaving the main window's selection", async () => {
      const window = await setup({ state: marked({ ownWindow: true }) });

      window.viewOf("persist:a")?.options.onWindowOpen(EVENT, PLAIN);
      await vi.advanceTimersByTimeAsync(0);

      expect([
        ids(window),
        viewOfTab(window, "c1")?.loaded.at(-1),
        window.shown,
      ]).toStrictEqual([
        [["gmail", "c1", "c2"], "gmail"],
        EVENT,
        ["window a/c1"],
      ]);
    });

    it("takes the link under Open Google apps in New window, which applies only with no links tab", async () => {
      const window = await setup({
        state: marked(),
        openAppsIn: () => "windows",
      });

      window.viewOf("persist:a")?.options.onWindowOpen(EVENT, PLAIN);
      await vi.advanceTimersByTimeAsync(0);
      await window.profiles.setOpensLinks(
        { profileId: "a", tabId: "c1" },
        false
      );
      window.viewOf("persist:a")?.options.onWindowOpen(EVENT, PLAIN);
      await vi.advanceTimersByTimeAsync(0);

      const [profile] = window.profiles.get().profiles;

      expect([
        viewOfTab(window, "c1")?.loaded,
        profile &&
          knownTabs(profile).find((tab) => tab.id === "new-1")?.ownWindow,
      ]).toStrictEqual([[EVENT], true]);
    });

    it("never reaches another profile's links tab, the link opening a new tab in its own profile", async () => {
      const window = await setup({ state: marked() });

      await window.profiles.setOpensLinks(
        { profileId: "a", tabId: "c1" },
        false
      );
      window.viewOf("persist:a")?.options.onWindowOpen(EVENT, PLAIN);
      await vi.advanceTimersByTimeAsync(0);

      expect([ids(window), ids(window, 1), window.shown]).toStrictEqual([
        [["gmail", "c1", "c2", "new-1"], "new-1"],
        [["gmail", "bc"], "gmail"],
        [],
      ]);
    });

    it("is never closed as a tab that only downloaded, staying on its page", async () => {
      const window = await setup({ state: marked() });

      window
        .viewOf("persist:a")
        ?.options.onWindowOpen(
          "https://calendar.google.com/calendar/ical/x.ics",
          PLAIN
        );
      await vi.advanceTimersByTimeAsync(0);

      const links = viewOfTab(window, "c1");

      window.tabs.closeIfOnlyDownloading(links?.webContentsId ?? 0);
      await vi.advanceTimersByTimeAsync(0);

      expect([ids(window), links?.closed]).toStrictEqual([
        [["gmail", "c1", "c2"], "c1"],
        false,
      ]);
    });

    it("lets its page unload past beforeunload only while a link sent to it loads, not on a reload or the page's own navigation", async () => {
      const answers: [string, boolean | undefined][] = [];
      const window = await setup({
        state: marked(),
        whileLoading: (options) => {
          answers.push(["loading", options.letsUnload?.()]);
        },
      });

      await window.profiles.selectTab({ profileId: "a", tabId: "c1" });

      const view = viewOfTab(window, "c1");

      answers.push(["own navigation", view?.options.letsUnload?.()]);
      view?.options.onWindowOpen(EVENT, PLAIN);
      await vi.advanceTimersByTimeAsync(0);
      answers.push(["after", view?.options.letsUnload?.()]);
      window.emit(view, { kind: "loaded" });
      window.tabs.reloadFront();
      answers.push(["reload", view?.options.letsUnload?.()]);

      // Gmail's launch load and the tab's first load come first.
      expect(answers).toStrictEqual([
        ["loading", false],
        ["loading", false],
        ["own navigation", false],
        ["loading", true],
        ["after", false],
        ["reload", false],
      ]);
    });

    it("keeps letting its page unload for a second link while the first one's load, which it replaced, settles", async () => {
      const held: (() => void)[] = [];
      const window = await setup({ state: marked(), heldLoads: held });

      await window.profiles.selectTab({ profileId: "a", tabId: "c1" });
      await vi.advanceTimersByTimeAsync(0);

      const view = viewOfTab(window, "c1");
      const before = held.length;

      view?.options.onWindowOpen(EVENT, PLAIN);
      await vi.advanceTimersByTimeAsync(0);
      view?.options.onWindowOpen(`${EVENT}/2`, PLAIN);
      await vi.advanceTimersByTimeAsync(0);

      const [first, second] = held.slice(before);

      first?.();
      await vi.advanceTimersByTimeAsync(0);

      const during = view?.options.letsUnload?.();

      second?.();
      await vi.advanceTimersByTimeAsync(0);

      expect([
        held.length - before,
        during,
        view?.options.letsUnload?.(),
      ]).toStrictEqual([2, true, false]);
    });

    it("is passed over by an open of a new tab, as Duplicate's", async () => {
      const window = await setup({ state: marked() });
      const calendar = APPS.find((app) => app.id === "calendar") as App;

      await window.tabs.open("a", calendar, EVENT, "c1");
      await vi.advanceTimersByTimeAsync(0);

      expect([ids(window), viewOfTab(window, "c1")?.loaded]).toStrictEqual([
        [["gmail", "c1", "new-1", "c2"], "new-1"],
        undefined,
      ]);
    });
  });
});
