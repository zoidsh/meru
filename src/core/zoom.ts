import { clamp } from "es-toolkit";

import { appForUrl, isAppId } from "./apps.ts";
import type { App, AppId } from "./apps.ts";
import type { State } from "./state.ts";

export type ZoomChange = "in" | "out" | "reset";

/** Chrome's zoom levels, as factors. */
export const ZOOM_LEVELS = [
  0.25,
  1 / 3,
  0.5,
  2 / 3,
  0.75,
  0.8,
  0.9,
  1,
  1.1,
  1.25,
  1.5,
  1.75,
  2,
  2.5,
  3,
  4,
  5,
] as const;

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 5;

// As Chrome's `PageZoom::Zoom`, so a factor a float's rounding left just off
// a level does not count as between two.
const EPSILON = 0.001;

/**
 * The factor after `change`: the next level above or below, from wherever
 * the factor is, or the same at either end; 1 for `reset`.
 */
export const nextZoom = (factor: number, change: ZoomChange): number => {
  if (change === "reset") {
    return 1;
  }

  const next =
    change === "in"
      ? ZOOM_LEVELS.find((level) => level > factor + EPSILON)
      : ZOOM_LEVELS.findLast((level) => level < factor - EPSILON);

  return next ?? factor;
};

/**
 * The key each app's factor is stored under. Docs, Sheets and Slides share
 * one zoom, by the app rather than the host, so they keep sharing wherever
 * Google serves them and no other app joins them on a shared host.
 */
export const ZOOM_KEYS: Readonly<Record<AppId, AppId>> = {
  gmail: "gmail",
  admin: "admin",
  ads: "ads",
  analytics: "analytics",
  appsScript: "appsScript",
  calendar: "calendar",
  chat: "chat",
  classroom: "classroom",
  contacts: "contacts",
  docs: "docs",
  drive: "drive",
  forms: "forms",
  gemini: "gemini",
  notebook: "notebook",
  groups: "groups",
  keep: "keep",
  meet: "meet",
  myaccount: "myaccount",
  photos: "photos",
  searchConsole: "searchConsole",
  sheets: "docs",
  sites: "sites",
  slides: "docs",
  tasks: "tasks",
  vids: "vids",
  voice: "voice",
};

const zoomKey = (appId: string) =>
  isAppId(appId) ? ZOOM_KEYS[appId] : undefined;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The stored factor of the app's key, as found, or 1 for anything else. */
const storedFactor = (zoom: unknown, appId: string) => {
  const key = zoomKey(appId);
  const entry = key !== undefined && isRecord(zoom) ? zoom[key] : undefined;

  return typeof entry === "number" && Number.isFinite(entry) ? entry : 1;
};

const profileOf = (state: State, profileId: string) =>
  state.profiles.find((profile) => profile.id === profileId);

/** The factor the app's pages show at in the profile. */
export const profileZoom = (state: State, profileId: string, appId: string) =>
  clamp(
    storedFactor(profileOf(state, profileId)?.zoom, appId),
    MIN_ZOOM,
    MAX_ZOOM
  );

/**
 * The state with the app's factor in the profile stepped by `change`; an
 * entry at 1 is removed, and so is a `zoom` left empty. Every other entry is
 * kept as found; a `zoom` that is no object is replaced. Nothing when the
 * factor does not change, the profile is unknown or the app is not one this
 * build knows.
 */
export const stepZoom = (
  state: State,
  profileId: string,
  appId: string,
  change: ZoomChange
): State | undefined => {
  const profile = profileOf(state, profileId);
  const key = zoomKey(appId);

  if (!profile || key === undefined) {
    return undefined;
  }

  const factor = storedFactor(profile.zoom, appId);
  const next = nextZoom(factor, change);

  if (next === factor) {
    return undefined;
  }

  const { [key]: _changed, ...others } = isRecord(profile.zoom)
    ? profile.zoom
    : {};
  const zoom = next === 1 ? others : { ...others, [key]: next };
  const { zoom: _zoom, ...rest } = profile;
  const changed = Object.keys(zoom).length > 0 ? { ...rest, zoom } : rest;

  return {
    ...state,
    profiles: state.profiles.map((each) => (each === profile ? changed : each)),
  };
};

/**
 * The app whose factor a page at `url` takes: the app claiming it, else
 * `fallback`, a tab's own app; nothing for a URL no app claims and no
 * fallback.
 */
export const zoomAppFor = (
  apps: readonly App[],
  url: string,
  fallback?: string
): string | undefined => appForUrl(apps, url)?.id ?? fallback;

/** Whose factor a zoom changes: an app's in a profile. */
export interface ZoomTarget {
  profileId: string;
  appId: string;
}

/**
 * The app whose zoom a window a page opened, or Meru's compose window,
 * takes at `url`: Gmail's on a Gmail page; none on any other, which does
 * not zoom.
 */
export const windowZoomApp = (apps: readonly App[], url: string) =>
  appForUrl(apps, url)?.id === "gmail" ? "gmail" : undefined;

/** The factor such a window shows at `url` in the profile. */
export const windowZoom = (
  apps: readonly App[],
  state: State,
  profileId: string,
  url: string
) => {
  const app = windowZoomApp(apps, url);

  return app === undefined ? 1 : profileZoom(state, profileId, app);
};
