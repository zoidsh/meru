import { APP_IDS, APPS, findApp } from "./apps.ts";
import type { AppId, UnlistedAppId } from "./apps.ts";
import type { Platform } from "./platform.ts";
import type { TitlebarAppsDisplay, TitlebarAppsPlacement } from "./settings.ts";
import type { SidebarState } from "./sidebar.ts";
import type { State } from "./state.ts";
import type { OpenHow } from "./tabs.ts";

/**
 * The Google apps a profile's list may show, in `APPS` order: every listed
 * one but Gmail.
 */
export const TITLEBAR_APP_IDS = APP_IDS.filter(
  (id): id is Exclude<AppId, "gmail" | UnlistedAppId> =>
    id !== "gmail" && findApp(APPS, id)?.listed === true
);

export type TitlebarAppId = (typeof TITLEBAR_APP_IDS)[number];

const isTitlebarAppId = (entry: unknown): entry is TitlebarAppId =>
  (TITLEBAR_APP_IDS as readonly unknown[]).includes(entry);

/**
 * The indexes of a stored list's shown entries: each app's first, Gmail,
 * unlisted apps, ids this build does not know, non-strings and repeats left
 * out.
 */
const shownIndexes = (entries: readonly unknown[]) => {
  const seen = new Set<unknown>();

  return entries.flatMap((entry, index) => {
    if (!isTitlebarAppId(entry) || seen.has(entry)) {
      return [];
    }

    seen.add(entry);

    return [index];
  });
};

/** A stored list's shown apps, in its order; anything but a list shows none. */
export const readTitlebarApps = (entries: unknown): TitlebarAppId[] =>
  Array.isArray(entries)
    ? shownIndexes(entries).map((index) => entries[index] as TitlebarAppId)
    : [];

const stored = (state: State, profileId: string) =>
  state.profiles.find((profile) => profile.id === profileId)?.titlebarApps;

/** The profile's shown apps, in its list's order. */
export const titlebarApps = (state: State, profileId: string) =>
  readTitlebarApps(stored(state, profileId));

const withEntries = (
  state: State,
  profileId: string,
  entries: unknown[]
): State => ({
  ...state,
  profiles: state.profiles.map((profile) =>
    profile.id === profileId ? { ...profile, titlebarApps: entries } : profile
  ),
});

/**
 * The profile's list with the app last; a stored value that is no list is
 * replaced by the app alone. Nothing when the profile is unknown, the app is
 * not one a list shows, or it shows already.
 */
export const addTitlebarApp = (
  state: State,
  profileId: string,
  appId: string
): State | undefined => {
  if (
    !state.profiles.some((profile) => profile.id === profileId) ||
    !isTitlebarAppId(appId) ||
    titlebarApps(state, profileId).includes(appId)
  ) {
    return undefined;
  }

  const entries = stored(state, profileId);

  return withEntries(state, profileId, [
    ...(Array.isArray(entries) ? entries : []),
    appId,
  ]);
};

/**
 * The profile's list without any entry of the app, every other kept in its
 * order; nothing when the app does not show.
 */
export const removeTitlebarApp = (
  state: State,
  profileId: string,
  appId: string
): State | undefined => {
  const entries = stored(state, profileId);

  if (
    !Array.isArray(entries) ||
    !titlebarApps(state, profileId).includes(appId as TitlebarAppId)
  ) {
    return undefined;
  }

  return withEntries(
    state,
    profileId,
    entries.filter((entry) => entry !== appId)
  );
};

/**
 * The profile's list with the app at `toIndex` of its shown apps, counted
 * from 0, and the app's repeats dropped. The shown apps trade places among
 * the indexes they held, so an entry that does not show stays at its index
 * past the dropped repeats. Nothing when the app does not show, `toIndex`
 * is out of range, or the app is there already and has no repeat.
 */
export const moveTitlebarApp = (
  state: State,
  profileId: string,
  appId: string,
  toIndex: number
): State | undefined => {
  const entries = stored(state, profileId);
  const shown = titlebarApps(state, profileId);
  const from = shown.indexOf(appId as TitlebarAppId);

  if (
    !Array.isArray(entries) ||
    from === -1 ||
    !Number.isInteger(toIndex) ||
    toIndex < 0 ||
    toIndex >= shown.length
  ) {
    return undefined;
  }

  const first = entries.indexOf(appId);
  const kept = entries.filter(
    (entry, index) => entry !== appId || index === first
  );

  if (from === toIndex && kept.length === entries.length) {
    return undefined;
  }

  const order = shown
    .toSpliced(from, 1)
    .toSpliced(toIndex, 0, appId as TitlebarAppId);
  const slots = shownIndexes(kept);

  return withEntries(
    state,
    profileId,
    kept.map((entry, index) => {
      const slot = slots.indexOf(index);

      return slot === -1 ? entry : order[slot];
    })
  );
};

/** The most shown apps Display Auto draws as buttons of their own. */
const EXPANDED_AT_MOST = 3;

/**
 * Where the control shows and in which form: the app buttons, or the one
 * button opening the chosen-apps launcher. Nothing with no shown apps, and
 * nothing under Placement Sidebar while the sidebar is hidden, whatever hid
 * it. At the sidebar's foot it is always the one button, and in the title
 * bar too while the buttons do not fit it.
 */
export const titlebarAppsControl = ({
  shown,
  display,
  placement,
  sidebar,
  buttonsFit = true,
}: {
  /** How many shown apps the selected profile has. */
  shown: number;
  display: TitlebarAppsDisplay;
  placement: TitlebarAppsPlacement;
  sidebar: SidebarState;
  /** Whether the title bar has room for every app's button; see `appButtonsFit`. */
  buttonsFit?: boolean;
}):
  | { place: "titlebar" | "sidebar"; form: "buttons" | "launcher" }
  | undefined => {
  if (shown === 0 || (placement === "sidebar" && sidebar === "hidden")) {
    return undefined;
  }

  if (
    placement === "sidebar" ||
    (placement === "auto" && sidebar !== "hidden")
  ) {
    return { place: "sidebar", form: "launcher" };
  }

  const buttons =
    buttonsFit &&
    (display === "expanded" ||
      (display === "auto" && shown <= EXPANDED_AT_MOST));

  return { place: "titlebar", form: buttons ? "buttons" : "launcher" };
};

/** A fraction of a pixel that layout's rounding may leave over. */
const ROUNDING = 0.5;

/**
 * Whether the title bar has room for one button per shown app, by what the
 * buttons need rather than what is drawn, so the answer is the same in
 * either form and nothing flips back and forth at the edge. `spare` is the
 * title bar's width less everything in it that cannot yield: its padding,
 * its left group, the drag gap's floor and the right-hand group as drawn,
 * the profile row yielding all its width first. `drawn` is how many
 * buttons the apps hold there now: theirs, the one button, or none while
 * the control is elsewhere. Each button more takes a step, a button and the
 * group's gap.
 */
export const appButtonsFit = ({
  spare,
  shown,
  drawn,
  step,
}: {
  spare: number;
  shown: number;
  drawn: number;
  step: number;
}) => spare + ROUNDING >= (shown - drawn) * step;

interface Modifiers {
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
}

/**
 * Cmd on macOS, Ctrl elsewhere, asks for the background, and with Shift as
 * well for a selected tab; Shift alone asks for a window. Alt and the
 * Windows key change nothing.
 */
const requestFromKeys = (
  platform: Platform,
  { metaKey, ctrlKey, shiftKey }: Modifiers
): OpenHow => {
  if (platform === "darwin" ? metaKey : ctrlKey) {
    return shiftKey ? "foreground" : "background";
  }

  return shiftKey ? "window" : "foreground";
};

const MAIN_BUTTON = 0;
const MIDDLE_BUTTON = 1;

/**
 * How a click on an app button or a launcher row asks the app to open, or
 * nothing. A middle click asks for the background whatever keys are held;
 * any other button but the main one opens nothing, nor does Ctrl with the
 * main button on macOS, the system's context click.
 */
export const clickRequest = (
  platform: Platform,
  event: Modifiers & { button: number }
): OpenHow | undefined => {
  if (event.button === MIDDLE_BUTTON) {
    return "background";
  }

  if (
    event.button !== MAIN_BUTTON ||
    (platform === "darwin" && event.ctrlKey)
  ) {
    return undefined;
  }

  return requestFromKeys(platform, event);
};

/**
 * How Enter or Space on a focused app button, or Enter on a launcher's
 * highlighted row, asks the app to open, as a click with the same keys
 * would; Ctrl on macOS changes nothing. Any other key opens nothing.
 */
export const keyRequest = (
  platform: Platform,
  event: Modifiers & { key: string }
): OpenHow | undefined =>
  event.key === "Enter" || event.key === " "
    ? requestFromKeys(platform, event)
    : undefined;

/**
 * How long after an app's last activation another of the same app is taken
 * for a double click or a held key's repeat rather than a second tab.
 */
export const REPEAT_OPEN_MS = 500;

/**
 * Whether an activation of an app opens it: not while the same app was
 * last activated, opened or ignored, less than `REPEAT_OPEN_MS` before, so
 * a double click, a burst of clicks or a held key opens one tab. Another
 * app is never held back. `now` is in milliseconds and must not step back,
 * or a button would stay shut until the clock caught up.
 */
export const createRepeatOpenGuard = (now: () => number) => {
  const last = new Map<string, number>();

  return (appId: string) => {
    const at = now();
    const previous = last.get(appId);

    last.set(appId, at);

    return previous === undefined || at - previous >= REPEAT_OPEN_MS;
  };
};
