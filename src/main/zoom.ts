import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import type { TabKey } from "#core/tabs.ts";
import type { ZoomChange, ZoomTarget } from "#core/zoom.ts";

/** What has the keys, as zoom tells it apart. */
export type ZoomFocus =
  /** The Settings window, which never zooms. */
  | { kind: "settings" }
  /**
   * The main window or a tab's own window, `ownWindow` naming the latter's
   * tab: its page, or the shell's document beside or over it.
   */
  | { kind: "tabs"; ownWindow: TabKey | undefined };

export interface ZoomTargetDeps {
  focus: () => ZoomFocus;
  /**
   * Whose zoom the page of the tab `ownWindow` names takes, or the main
   * window's front tab's; nothing for a tab with no page.
   */
  tabTarget: (ownWindow?: TabKey) => ZoomTarget | undefined;
}

/**
 * Whose factor a zoom changes now: the app of the page in front of where
 * the focus is, in its profile. A shell document never zooms, since its view
 * does not grow with it; the page it serves does instead.
 */
export const zoomTarget = ({
  focus,
  tabTarget,
}: ZoomTargetDeps): ZoomTarget | undefined => {
  const focused = focus();

  return focused.kind === "tabs" ? tabTarget(focused.ownWindow) : undefined;
};

export interface ZoomDeps {
  target: () => ZoomTarget | undefined;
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
 * the focus for its profile, kept, and sets every page of it to that.
 */
export const createZoom =
  ({ target, setZoom, apply, log }: ZoomDeps) =>
  async (change: ZoomChange) => {
    const zoomed = target();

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
