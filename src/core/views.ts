import { paneRectangles, paneTabs } from "./pane-tree.ts";
import type { PaneRectangle, PaneTree } from "./pane-tree.ts";
import { shownPanes } from "./split.ts";
import {
  inOwnWindow,
  isPinned,
  hasNoPages,
  knownTabs,
  opensAtLaunch,
  selectedProfile,
} from "./state.ts";
import type { Profile, State } from "./state.ts";
import { tabKey } from "./tabs.ts";
import type { TabKey } from "./tabs.ts";

/**
 * Where each shown tab's view sits in the page area `area`: the whole of it
 * for a tab alone, else its pane's rectangle.
 */
export const placeShown = (
  plan: Pick<ViewPlan, "shown" | "panes">,
  area: PaneRectangle["bounds"]
): PaneRectangle[] =>
  plan.panes
    ? paneRectangles(plan.panes, area)
    : plan.shown.map(({ tabId }) => ({ tabId, bounds: area }));

/**
 * The profile whose Open at Launch tabs open now, once a session: the
 * selected profile's first, as soon as it has not had them, then each other
 * awake profile's in order, one profile at a time, while no other's are
 * still loading (`waiting`), so a launch with many profiles does not load
 * every page at once. A sleeping profile's tabs wait until it is woken.
 */
export const nextLaunch = (
  state: State,
  launched: ReadonlySet<string>,
  waiting: boolean
): Profile | undefined => {
  const due = (profile: Profile) =>
    !launched.has(profile.id) && !hasNoPages(state, profile);
  const selected = selectedProfile(state);

  if (due(selected)) {
    return selected;
  }

  return waiting ? undefined : state.profiles.find(due);
};

export interface ViewPlan {
  /** The tabs that have a view, in the order of the profiles and their tabs. */
  views: TabKey[];
  /**
   * The selected tab of the selected profile, unless it has none or sleeps;
   * never a tab in its own window.
   */
  front?: TabKey;
  /**
   * The tabs on screen: every pane's while the front tab is in its profile's
   * split, in reading order, else the front tab alone.
   */
  shown: TabKey[];
  /** The split's tree while it shows, which places the shown views. */
  panes?: PaneTree;
  /**
   * The tabs in windows of their own, each its window's one page, of an
   * awake profile whose Open at Launch tabs have opened, as they open with
   * them: every unpinned one, which never sleeps, and a pinned one only
   * while it is to have a view, as one that has a view, opens at launch or
   * is opened in the background does, and not while it sleeps, its window
   * closed.
   */
  windows: TabKey[];
  /** Open at Launch tabs to load now, without showing them. */
  opening: TabKey[];
  /** The profile whose Open at Launch tabs those are, opened once. */
  launched: string[];
}

/**
 * What the main window shows: the selected profile's selected tab, unless it
 * is in its own window, and every pane of its split while that shows.
 */
export const onScreen = (
  state: State
): Pick<ViewPlan, "front" | "shown" | "panes"> => {
  const profile = selectedProfile(state);
  const front = knownTabs(profile).some(
    (tab) => tab.id === profile.selectedTabId && !inOwnWindow(tab)
  )
    ? { profileId: profile.id, tabId: profile.selectedTabId }
    : undefined;
  const panes = front && shownPanes(profile);
  const alone = front ? [front] : [];

  return {
    ...(front && { front }),
    shown: panes
      ? paneTabs(panes).map((tabId) => ({ profileId: profile.id, tabId }))
      : alone,
    ...(panes && { panes }),
  };
};

/**
 * A tab gets its view when it is first on screen, or opened as its profile's
 * Open at Launch tabs are, or opened in the background, and keeps it,
 * hidden, while another is on screen, until it is closed or put to sleep,
 * or its profile is removed or put to sleep: a sleeping profile has no view
 * at all. `existing` is the keys of the tabs that have a view now,
 * `launched` the profiles whose Open at Launch tabs were opened this
 * session, `sleeping` the tabs put to sleep, which stay without a view even
 * on screen, `waiting` whether Open at Launch tabs opened before are still
 * loading, and `background` the tabs being opened in the background, which
 * load now without showing.
 */
export const planViews = (
  state: State,
  existing: readonly string[],
  launched: ReadonlySet<string>,
  sleeping: ReadonlySet<string> = new Set(),
  waiting = false,
  background: ReadonlySet<string> = new Set()
): ViewPlan => {
  const { front, shown, panes } = onScreen(state);
  const next = nextLaunch(state, launched, waiting);
  const launching = next ? [next] : [];
  const opening = launching.flatMap((candidate) =>
    knownTabs(candidate)
      .filter(opensAtLaunch)
      .map((tab) => ({ profileId: candidate.id, tabId: tab.id }))
  );
  const opensNow = new Set(launching.map((candidate) => candidate.id));
  const awake = new Set(
    [
      ...existing,
      ...opening.map(tabKey),
      ...shown.map(tabKey),
      ...background,
    ].filter((key) => !sleeping.has(key))
  );
  const windows = state.profiles.flatMap((candidate) =>
    !hasNoPages(state, candidate) &&
    (launched.has(candidate.id) || opensNow.has(candidate.id))
      ? knownTabs(candidate)
          .filter(
            (tab) =>
              inOwnWindow(tab) &&
              (!isPinned(tab) ||
                awake.has(tabKey({ profileId: candidate.id, tabId: tab.id })))
          )
          .map((tab) => ({ profileId: candidate.id, tabId: tab.id }))
      : []
  );
  const kept = new Set([...awake, ...windows.map(tabKey)]);

  return {
    views: state.profiles.flatMap((candidate) =>
      (hasNoPages(state, candidate) ? [] : knownTabs(candidate))
        .map((tab) => ({ profileId: candidate.id, tabId: tab.id }))
        .filter((key) => kept.has(tabKey(key)))
    ),
    ...(front && { front }),
    shown,
    ...(panes && { panes }),
    windows,
    opening,
    launched: launching.map((candidate) => candidate.id),
  };
};
