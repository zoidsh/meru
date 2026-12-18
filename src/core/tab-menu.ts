import { findApp } from "./apps.ts";
import type { App } from "./apps.ts";
import type { RemovedTab } from "./closed-tabs.ts";
import { menuOfGroups, menuPointInside } from "./context-menu.ts";
import type { MenuEntry, MenuItemEntry, MenuPoint } from "./context-menu.ts";
import { drawnTabs, listedTabs } from "./drawn-tabs.ts";
import { isWebUrl } from "./google-redirect.ts";
import { canMarkSleepWhenIdle, coveredByIdleSleep } from "./idle-sleep.ts";
import { openableApps } from "./open-app.ts";
import type { OpenAppsIn, SleepIdleTabs } from "./settings.ts";
import { isInSplit, isMaximized, splitPanes } from "./split.ts";
import { canOpenLinks, inOwnWindow, isPinned, opensLinks } from "./state.ts";
import type { Profile, State, Tab } from "./state.ts";
import {
  canCloseTab,
  canMoveToOwnWindow,
  closeTab,
  findTab,
  startsInOwnWindow,
} from "./tabs.ts";
import type { TabKey } from "./tabs.ts";
import type { Size } from "./window-bounds.ts";

/** Every item a tab's context menu can hold, in the design's order. */
export const TAB_MENU_ITEMS = [
  "newAppTab",
  "newAppWindow",
  "sleep",
  "wake",
  "sleepWhenIdle",
  "reload",
  "duplicate",
  "copyUrl",
  "openInBrowser",
  "pin",
  "unpin",
  "openAtLaunch",
  "opensLinks",
  "bookmark",
  "removeBookmark",
  "splitRight",
  "splitDown",
  "maximize",
  "restore",
  "separate",
  "moveToNewWindow",
  "moveToMainWindow",
  "close",
  "closeOthers",
  "closeBelow",
] as const;

export type TabMenuItemId = (typeof TAB_MENU_ITEMS)[number];

/** What More options in a tab's own window holds, in the design's order. */
export const OWN_WINDOW_MENU_ITEMS = [
  "moveToMainWindow",
  "copyUrl",
  "openInBrowser",
] as const satisfies readonly TabMenuItemId[];

export type OwnWindowMenuItemId = (typeof OWN_WINDOW_MENU_ITEMS)[number];

/** A tab's menu asked for at a point of its window's content area. */
export interface TabMenuRequest extends TabKey, MenuPoint {}

/** What the tab's page is now, which some items follow. */
export interface TabPage {
  /** Whether it has a page, else it sleeps. */
  loaded: boolean;
  /**
   * The URL its page shows now, where it has a page; the saved one, which
   * lags behind it, is used otherwise.
   */
  url?: string | undefined;
  /**
   * Whether its page is bookmarked, or `undefined` while it cannot be, as a
   * Gmail, sleeping, loading or failed page.
   */
  bookmarked: boolean | undefined;
}

const profileOf = (state: State, profileId: string) =>
  state.profiles.find((candidate) => candidate.id === profileId);

/**
 * The tabs Close other tabs closes, top to bottom as drawn: every other the
 * sidebar lists that can close, so a window of its own stays open while the
 * sidebar leaves it out.
 */
const othersOf = (profile: Profile, tab: Tab, showWindows: boolean) =>
  listedTabs(drawnTabs(profile), showWindows).filter(
    (other) => other !== tab && canCloseTab(other)
  );

/**
 * The tabs Close tabs below closes: those the sidebar lists after it that
 * can close; none below a tab it does not list.
 */
const belowOf = (profile: Profile, tab: Tab, showWindows: boolean) => {
  const order = listedTabs(drawnTabs(profile), showWindows);
  const at = order.indexOf(tab);

  return at === -1 ? [] : order.slice(at + 1).filter(canCloseTab);
};

type Item = MenuItemEntry<TabMenuItemId>;

const item = (
  id: TabMenuItemId,
  enabled: boolean,
  more: Pick<Item, "checked" | "command"> = {}
): Item => ({ kind: "item", id, enabled, ...more });

/** Whether Open in Default Browser can take the URL: a web page's, with no credentials. */
export const opensInBrowser = (url: string) =>
  URL.canParse(url) && isWebUrl(new URL(url));

/** Bookmark tab or Remove bookmark, while the page can be bookmarked. */
const bookmarkItems = (bookmarked: boolean | undefined): Item[] =>
  bookmarked === undefined
    ? []
    : [
        item(bookmarked ? "removeBookmark" : "bookmark", true, {
          command: "tab.bookmark",
        }),
      ];

/**
 * New <app> Tab, or New <app> Window where the profile opens Google apps in
 * new windows, for a tab whose app New tab lists for its profile: a listed
 * app that may have another tab.
 */
const newAppItems = (
  profile: Profile,
  app: App | undefined,
  openAppsIn: OpenAppsIn
): Item[] =>
  app && openableApps([app], profile).length > 0
    ? [
        item(
          startsInOwnWindow({ app, split: false, openAppsIn })
            ? "newAppWindow"
            : "newAppTab",
          true
        ),
      ]
    : [];

/**
 * Sleep, or Wake without a page, then Sleep When Idle, a checkbox, in every
 * mode of `sleepIdleTabs`, checked while the tab will sleep by itself under
 * its mark and the setting. A tab in its own window never sleeps there, so
 * has Wake alone, while pinned and asleep, its window closed. On Gmail's tab
 * and one in its own window, neither of which ever sleeps by itself whatever
 * its mark, Sleep When Idle shows unchecked and disabled.
 */
const sleepItems = (
  tab: Tab,
  page: TabPage,
  sleepIdleTabs: SleepIdleTabs
): Item[] => {
  const own = inOwnWindow(tab);
  const marks = canMarkSleepWhenIdle(tab) && !own;
  const sleepWhenIdle = item("sleepWhenIdle", marks, {
    checked: marks && coveredByIdleSleep(tab, sleepIdleTabs),
  });

  if (own) {
    return [
      ...(isPinned(tab) && !page.loaded ? [item("wake", true)] : []),
      sleepWhenIdle,
    ];
  }

  return [item(page.loaded ? "sleep" : "wake", true), sleepWhenIdle];
};

/**
 * The tab's context menu, in the design's groups; nothing for a tab that is
 * not shown. New <app> Tab comes first, as `newAppItems` has it, for a
 * sleeping tab and one in its own window too. Sleep or Wake and Sleep When
 * Idle follow, as `sleepItems` has them. Reload wakes one asleep. Duplicate needs an app that can have more than
 * one tab; a pinned tab has Unpin, Open at Launch and no Close tab. Open
 * <app> Links Here, a checkbox, is there for any app but Gmail, in the main
 * window or its own. Bookmark
 * tab or Remove bookmark is there while the page can be bookmarked. Split
 * right and Split down split beside the tab, starting a split where it is in
 * none; Maximize pane, or Restore panes while its split is maximized, and
 * Separate from split take one in a split. Any tab can move to a new window;
 * one in its own window offers Move to main window in its place, no Sleep,
 * since it never sleeps there, Wake only while pinned and asleep, its window
 * closed, and neither splitting nor pinning, which are the main window's.
 * Close other tabs and Close tabs
 * below count only the tabs the sidebar lists, as `showWindows` has it.
 */
export const tabMenu = (
  state: State,
  key: TabKey,
  apps: readonly App[],
  page: TabPage,
  sleepIdleTabs: SleepIdleTabs,
  showWindows: boolean,
  openAppsIn: OpenAppsIn
): MenuEntry<TabMenuItemId>[] | undefined => {
  const profile = profileOf(state, key.profileId);
  const tab = findTab(state, key);

  if (!profile || !tab) {
    return;
  }

  const app = findApp(apps, tab.app);
  const pinned = isPinned(tab);
  const own = inOwnWindow(tab);
  const paned = isInSplit(profile, tab.id);
  const asSelected = { ...profile, selectedTabId: tab.id };
  const maximizes = paned && splitPanes(asSelected) !== undefined;

  return menuOfGroups<TabMenuItemId>([
    newAppItems(profile, app, openAppsIn),
    sleepItems(tab, page, sleepIdleTabs),
    [
      item("reload", true, { command: "tab.reload" }),
      item("duplicate", app !== undefined && !app.singleInstance),
      item("copyUrl", true),
      item("openInBrowser", opensInBrowser(page.url ?? tab.url)),
    ],
    [
      item(pinned ? "unpin" : "pin", !own, { command: "tab.pin" }),
      ...(pinned
        ? [item("openAtLaunch", true, { checked: tab.openAtLaunch === true })]
        : []),
      ...(canOpenLinks(tab)
        ? [item("opensLinks", true, { checked: opensLinks(profile, tab) })]
        : []),
      ...bookmarkItems(page.bookmarked),
    ],
    [
      item("splitRight", !own, { command: "tab.splitRight" }),
      item("splitDown", !own, { command: "tab.splitDown" }),
      item(isMaximized(asSelected) ? "restore" : "maximize", maximizes, {
        command: "tab.maximize",
      }),
      item("separate", paned, { command: "tab.separate" }),
    ],
    [
      own
        ? item("moveToMainWindow", true, { command: "tab.moveToMainWindow" })
        : item("moveToNewWindow", canMoveToOwnWindow(tab), {
            command: "tab.moveToNewWindow",
          }),
    ],
    [
      ...(canCloseTab(tab)
        ? [item("close", true, { command: "tab.close" })]
        : []),
      item("closeOthers", othersOf(profile, tab, showWindows).length > 0),
      item("closeBelow", belowOf(profile, tab, showWindows).length > 0),
    ],
  ]);
};

/**
 * More options in the titlebar of the tab's own window: Move to main
 * window, Copy URL and Open in default browser. A pinned tab's Open at
 * Launch is left to its menu in the sidebar, which always lists it. Nothing
 * for a tab not in its own window.
 */
export const ownWindowMenu = (
  state: State,
  key: TabKey,
  url?: string
): MenuEntry<OwnWindowMenuItemId>[] | undefined => {
  const tab = findTab(state, key);

  if (!tab || !inOwnWindow(tab)) {
    return;
  }

  return [
    {
      kind: "item",
      id: "moveToMainWindow",
      enabled: true,
      command: "tab.moveToMainWindow",
    },
    { kind: "item", id: "copyUrl", enabled: true },
    {
      kind: "item",
      id: "openInBrowser",
      enabled: opensInBrowser(url ?? tab.url),
    },
  ];
};

/**
 * The menu for a tab asked for at a point, if the tab is shown, of the
 * selected profile or in its own window, and the point in the content
 * area, in whole CSS pixels.
 */
export const tabMenuAt = (
  state: State,
  request: TabMenuRequest,
  contentSize: Size
): TabMenuRequest | undefined => {
  const { profileId, tabId, x, y } = request;
  const tab = findTab(state, { profileId, tabId });

  return menuPointInside(request, contentSize) &&
    tab &&
    (profileId === state.selectedProfileId || inOwnWindow(tab))
    ? { profileId, tabId, x, y }
    : undefined;
};

/** The state after a close of several tabs, and each tab it took out, in the order it did. */
export interface CloseResult {
  state: State;
  removed: RemovedTab[];
}

/**
 * Closes `closing` in its order, each at its index once those before it are
 * gone; where that takes the selected tab, the tab the menu was opened on
 * is selected in its place.
 */
const closeAll = (
  state: State,
  key: TabKey,
  closing: readonly Tab[]
): CloseResult | undefined => {
  const selected = profileOf(state, key.profileId)?.selectedTabId;
  const removed: RemovedTab[] = [];
  let next = state;

  for (const tab of closing) {
    const index = profileOf(next, key.profileId)?.tabs.indexOf(tab) ?? -1;
    const closed = closeTab(next, { profileId: key.profileId, tabId: tab.id });

    if (closed && index !== -1) {
      next = closed;
      removed.push({ tab, index });
    }
  }

  if (next === state) {
    return;
  }

  return {
    state: closing.some((tab) => tab.id === selected)
      ? {
          ...next,
          profiles: next.profiles.map((profile) =>
            profile.id === key.profileId
              ? { ...profile, selectedTabId: key.tabId }
              : profile
          ),
        }
      : next,
    removed,
  };
};

/**
 * Closes every other tab of the profile that can close and, with Show
 * windows in the sidebar off, is in the main window, top to bottom as drawn.
 */
export const closeOtherTabs = (
  state: State,
  key: TabKey,
  showWindows: boolean
) => {
  const profile = profileOf(state, key.profileId);
  const tab = findTab(state, key);

  return profile && tab
    ? closeAll(state, key, othersOf(profile, tab, showWindows))
    : undefined;
};

/** Closes the tabs the sidebar lists after the tab that can close, top to bottom. */
export const closeTabsBelow = (
  state: State,
  key: TabKey,
  showWindows: boolean
) => {
  const profile = profileOf(state, key.profileId);
  const tab = findTab(state, key);

  return profile && tab
    ? closeAll(state, key, belowOf(profile, tab, showWindows))
    : undefined;
};

/**
 * Where Duplicate puts the copy of `tab`: right after it, or, for a pinned
 * one, at the end of the list, since the copy is not pinned. Returns the id
 * to put it after, or `undefined` to append it.
 */
export const duplicatePlace = (tab: Tab) =>
  isPinned(tab) ? undefined : tab.id;
