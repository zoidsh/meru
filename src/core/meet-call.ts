import { appForUrl } from "./apps.ts";
import type { App } from "./apps.ts";
import { knownTabs } from "./state.ts";
import type { State } from "./state.ts";
import { tabKey } from "./tabs.ts";
import type { TabKey } from "./tabs.ts";

/** v3's keys, held system-wide while a Meet tab is open. */
export const MEET_KEYS = {
  microphone: "CommandOrControl+Shift+1",
  camera: "CommandOrControl+Shift+2",
} as const;

export type MeetToggle = keyof typeof MEET_KEYS;

/**
 * The tabs of every profile whose page Meet claims now, home included, by
 * the page's URL rather than the tab's app; `pageUrl` answers nothing for a
 * tab with no page, asleep, never loaded or of a profile disabled or asleep.
 */
export const meetTabs = (
  apps: readonly App[],
  state: State,
  pageUrl: (key: TabKey) => string | undefined
): TabKey[] =>
  state.profiles.flatMap((profile) =>
    knownTabs(profile)
      .map((tab) => ({ profileId: profile.id, tabId: tab.id }))
      .filter((key) => {
        const url = pageUrl(key);

        return url !== undefined && appForUrl(apps, url)?.id === "meet";
      })
  );

/**
 * The Meet tabs in the order each began to count, the one the keys act on
 * last: those still counting keep their places, those gone are dropped and
 * new ones are appended in `current`'s order.
 */
export const followMeetOrder = (
  order: readonly TabKey[],
  current: readonly TabKey[]
): TabKey[] => {
  const now = new Set(current.map(tabKey));
  const kept = order.filter((key) => now.has(tabKey(key)));
  const had = new Set(kept.map(tabKey));

  return [...kept, ...current.filter((key) => !had.has(tabKey(key)))];
};

/** The order with `key` moved last, as v3 did when a tab's own window took focus. */
export const focusMeetTab = (
  order: readonly TabKey[],
  key: TabKey
): TabKey[] => {
  const keyed = tabKey(key);
  const found = order.find((each) => tabKey(each) === keyed);

  return found
    ? [...order.filter((each) => tabKey(each) !== keyed), found]
    : [...order];
};
