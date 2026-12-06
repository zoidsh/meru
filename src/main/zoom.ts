import type { App } from "#core/apps.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import type { TabKey } from "#core/tabs.ts";
import { windowZoomApp } from "#core/zoom.ts";
import type { ZoomChange, ZoomTarget } from "#core/zoom.ts";
import type { ZoomPages } from "#platform/zoom.ts";

import type { SenderRegistry } from "./senders.ts";

/** What has the keys, as zoom tells it apart. */
export type ZoomFocus =
  /** The Settings window, which never zooms. */
  | { kind: "settings" }
  /**
   * A window a page of the profile opened, or Meru's compose window for it,
   * showing `url`.
   */
  | { kind: "window"; profileId: string; url: string }
  /**
   * A tab's page, `tab` naming it: the page that heard the key, or the page
   * of the own window with the keys, its documents among them; `undefined`
   * for the main window's front tab, under its shell or documents.
   */
  | { kind: "tabs"; tab: TabKey | undefined };

export interface ZoomFocusDeps {
  /** Whether the Settings window has the keys. */
  settingsFocused: () => boolean;
  /** The tab whose own window has the keys, its page or one of its documents. */
  ownWindow: () => TabKey | undefined;
  identify: SenderRegistry["identify"];
  pages: Pick<ZoomPages, "focusedId" | "url">;
}

/**
 * What has the keys: the web contents `from` names, where a key was heard,
 * else the one the system says is focused.
 */
export const createZoomFocus =
  ({ settingsFocused, ownWindow, identify, pages }: ZoomFocusDeps) =>
  (from?: number): ZoomFocus => {
    const id = from ?? pages.focusedId();
    const identity = id === undefined ? undefined : identify(id);

    if (identity?.role === "child-window" && id !== undefined) {
      return {
        kind: "window",
        profileId: identity.profileId,
        url: pages.url(id) ?? "",
      };
    }

    if (
      identity?.role === "settings" ||
      (from === undefined && settingsFocused())
    ) {
      return { kind: "settings" };
    }

    // The wheel's zoom comes from the page under the pointer, focused or not.
    if (identity?.role === "content-view") {
      return {
        kind: "tabs",
        tab: { profileId: identity.profileId, tabId: identity.tabId },
      };
    }

    return { kind: "tabs", tab: ownWindow() };
  };

export interface ZoomTargetDeps {
  apps: readonly App[];
  /**
   * Whose zoom the page of the tab `tab` takes, or the main window's front
   * tab's; nothing for a tab with no page.
   */
  tabTarget: (tab?: TabKey) => ZoomTarget | undefined;
}

/**
 * Whose factor a zoom changes with `focus` holding the keys: the app of the
 * page in front of it, in its profile. A shell document never zooms, since
 * its view does not grow with it; the page it serves does instead. A window
 * a page opened zooms its profile's Gmail while it shows Gmail, and nothing
 * otherwise; Settings never zooms.
 */
export const zoomTarget = (
  focus: ZoomFocus,
  { apps, tabTarget }: ZoomTargetDeps
): ZoomTarget | undefined => {
  switch (focus.kind) {
    case "window": {
      const appId = windowZoomApp(apps, focus.url);

      return appId === undefined
        ? undefined
        : { profileId: focus.profileId, appId };
    }
    case "tabs": {
      return tabTarget(focus.tab);
    }
    default: {
      return undefined;
    }
  }
};

export interface ApplyZoomDeps {
  views: {
    /** Sets each of the profile's tabs' pages to its app's factor. */
    applyZoom: (profileId: string) => void;
    /** The factor of a window of the profile at `url`. */
    windowZoom: (profileId: string, url: string) => number;
  };
  identify: SenderRegistry["identify"];
  pages: Pick<ZoomPages, "ids" | "url" | "setZoomFactor">;
}

/**
 * Sets every page of the profile to its app's factor as stored now: its
 * tabs' pages, and the windows its pages and Meru opened for it.
 */
export const createApplyZoom =
  ({ views, identify, pages }: ApplyZoomDeps) =>
  (profileId: string) => {
    views.applyZoom(profileId);

    for (const id of pages.ids()) {
      const identity = identify(id);
      const url = pages.url(id);

      if (
        identity?.role === "child-window" &&
        identity.profileId === profileId &&
        url !== undefined
      ) {
        pages.setZoomFactor(id, views.windowZoom(profileId, url));
      }
    }
  };

export interface ZoomDeps {
  target: (from?: number) => ZoomTarget | undefined;
  /** Steps the app's factor in the profile; says whether it changed. */
  setZoom: (
    profileId: string,
    appId: string,
    change: ZoomChange
  ) => Promise<boolean>;
  /** Sets every page of the profile to its app's factor as stored now. */
  apply: (profileId: string) => void;
  log: Log;
}

/**
 * Actual Size, Zoom In and Zoom Out: steps the factor of the app in front of
 * the focus, or of the web contents `from` names, for its profile, kept, and
 * sets every page of it to that.
 */
export const createZoom =
  ({ target, setZoom, apply, log }: ZoomDeps) =>
  async (change: ZoomChange, from?: number) => {
    const zoomed = target(from);

    if (!zoomed) {
      return;
    }

    try {
      if (await setZoom(zoomed.profileId, zoomed.appId, change)) {
        apply(zoomed.profileId);
      }
    } catch (error) {
      log("zoom-save-failed", { error: scrub.error(error) });
    }
  };
