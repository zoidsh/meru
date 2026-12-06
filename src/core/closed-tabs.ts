import type { App } from "./apps.ts";
import { splitBoxes } from "./split.ts";
import { isTab, knownTabs } from "./state.ts";
import type { Profile, State, Tab, TabEntry } from "./state.ts";

/** How many closed tabs a profile's list keeps, the oldest dropped first. */
export const CLOSED_TABS_KEPT = 25;

/** A closed tab as Reopen Closed Tab brings it back. */
export interface ClosedTab {
  app: string;
  url: string;
  title: string;
  /** Its index in the profile's stored `tabs` the moment it was removed. */
  index: number;
  sleepWhenIdle?: true;
  openAtLaunch?: true;
}

/** A tab a close took out of the stored list, and where it stood. */
export interface RemovedTab {
  tab: Tab;
  index: number;
}

/** The entry for `tab`, at `url`, the page it was on. */
export const closedTab = (
  { tab, index }: RemovedTab,
  url: string
): ClosedTab => ({
  app: tab.app,
  url,
  title: tab.title,
  index,
  ...(tab.sleepWhenIdle === true && { sleepWhenIdle: true }),
  ...(tab.openAtLaunch === true && { openAtLaunch: true }),
});

/** The list with `entries` recorded after it, newest last, at most `CLOSED_TABS_KEPT`. */
export const recordClosed = (
  list: readonly ClosedTab[],
  entries: readonly ClosedTab[]
): readonly ClosedTab[] => [...list, ...entries].slice(-CLOSED_TABS_KEPT);

/**
 * The list without the newest entries whose app cannot open now, up to the
 * newest that can; the same list when that is the newest already.
 */
export const openableClosed = (
  list: readonly ClosedTab[],
  canOpen: (app: string) => boolean
): readonly ClosedTab[] => {
  let end = list.length;

  while (end > 0 && !canOpen(list[end - 1]?.app ?? "")) {
    end -= 1;
  }

  return end === list.length ? list : list.slice(0, end);
};

/** The one test of whether Reopen Closed Tab has a tab to bring back. */
export const canReopen = (
  list: readonly ClosedTab[],
  canOpen: (app: string) => boolean
) => openableClosed(list, canOpen).length > 0;

/**
 * The newest entry that can open, and the list left once it and every newer
 * one that cannot are gone; nothing when none can.
 */
export const takeClosed = (
  list: readonly ClosedTab[],
  canOpen: (app: string) => boolean
): { entry: ClosedTab; rest: readonly ClosedTab[] } | undefined => {
  const openable = openableClosed(list, canOpen);
  const entry = openable.at(-1);

  return entry && { entry, rest: openable.slice(0, -1) };
};

/**
 * The tab a reopened entry of `app` uses rather than a new one: the
 * profile's tab of a single-instance app, which takes the URL.
 */
export const reopensIn = (
  profile: Pick<Profile, "tabs">,
  app: Pick<App, "id" | "singleInstance">
): string | undefined =>
  app.singleInstance
    ? knownTabs(profile).find((tab) => tab.app === app.id)?.id
    : undefined;

const entryId = (entry: TabEntry | undefined) =>
  entry && isTab(entry) ? entry.id : undefined;

/**
 * Where an entry recorded at `index` goes back in `tabs`: there, clamped to
 * the list's end, or right after a split's box it would land inside, so it
 * stands below the box in the sidebar and outside it.
 */
export const reopenIndex = (
  profile: Pick<Profile, "tabs" | "splits">,
  index: number
) => {
  const at = Math.min(Math.max(0, index), profile.tabs.length);
  const before = entryId(profile.tabs[at - 1]);
  const here = entryId(profile.tabs[at]);
  const box = splitBoxes(profile).find(
    ({ tabs }) =>
      before !== undefined &&
      here !== undefined &&
      tabs.includes(before) &&
      tabs.includes(here)
  );

  if (!box) {
    return at;
  }

  const last = Math.max(
    ...box.tabs.map((tabId) =>
      profile.tabs.findIndex((entry) => entryId(entry) === tabId)
    )
  );

  return last + 1;
};

/**
 * Puts the entry back as a new tab `tabId` of the profile, at its place,
 * selected: a plain tab in the main window, never pinned, in no split, with
 * only the Sleep When Idle and Open at Launch it had. Nothing for a profile
 * not listed or an id it has.
 */
export const reopenClosedTab = (
  state: State,
  profileId: string,
  entry: ClosedTab,
  tabId: string
): State | undefined => {
  const profile = state.profiles.find(({ id }) => id === profileId);

  if (!profile || profile.tabs.some((each) => entryId(each) === tabId)) {
    return;
  }

  const tab: Tab = {
    id: tabId,
    app: entry.app,
    url: entry.url,
    title: entry.title,
    // Gmail with no pinned key reads as pinned, as it was before pinning.
    ...(entry.app === "gmail" && { pinned: false }),
    ...(entry.sleepWhenIdle && { sleepWhenIdle: true }),
    ...(entry.openAtLaunch && { openAtLaunch: true }),
  };

  return {
    ...state,
    profiles: state.profiles.map((candidate) =>
      candidate === profile
        ? {
            ...profile,
            tabs: profile.tabs.toSpliced(
              reopenIndex(profile, entry.index),
              0,
              tab
            ),
            selectedTabId: tabId,
          }
        : candidate
    ),
  };
};
