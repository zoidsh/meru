import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import { coversPage } from "#core/overlay.ts";
import type { SwipeGestures } from "#platform/swipe-gesture.ts";
import type { ViewHost } from "#platform/view-host.ts";

import type { Overlays } from "../overlay.ts";
import type { OwnWindows } from "../own-windows.ts";
import type { ScrollEdges } from "../scroll-edges.ts";
import type { createTabViews } from "../tab-views.ts";
import { createTwoFingerSwipe } from "../two-finger-swipe.ts";
import { pageCovered } from "./page-covered.ts";
import {
  exposeSwipeGesturesToSuite,
  suiteSwipeGestures,
} from "./test-build.ts";

/** Back and Forward on macOS's two-finger swipe over a page of the main window or a tab's own. */
export const wireTwoFingerSwipe = ({
  log,
  load,
  windowIdOf,
  shell,
  ownWindows,
  views,
  overlays,
  scrollEdges,
}: {
  log: Log;
  /** The addon, or none where the platform has no two-finger swipe. */
  load: () => SwipeGestures | undefined;
  windowIdOf: (handle: Buffer) => number | undefined;
  shell: { window: { host: ViewHost } };
  ownWindows: Pick<OwnWindows, "tabOfWindow" | "findBounds" | "cardContentsId">;
  views: Pick<
    ReturnType<typeof createTabViews>,
    "navigation" | "goBack" | "goForward" | "pageAt" | "tabOfPage"
  >;
  overlays: Pick<Overlays, "current" | "viewBounds">;
  scrollEdges: Pick<ScrollEdges, "of">;
}) => {
  let loaded: SwipeGestures | undefined;

  try {
    loaded = load();
  } catch (error) {
    log("swipe-gestures-unavailable", { error: scrub.error(error) });
  }

  exposeSwipeGesturesToSuite(loaded);

  const gestures = suiteSwipeGestures(loaded);

  if (!gestures) {
    return;
  }

  createTwoFingerSwipe({
    gestures,
    windowIdOf,
    mainWindowId: () => shell.window.host.hostId,
    ownWindowTab: ownWindows.tabOfWindow,
    pageAt: views.pageAt,
    tabOfPage: views.tabOfPage,
    covered: pageCovered({ overlays, ownWindows }),
    overlays: (key) => {
      if (key !== undefined) {
        const find = ownWindows.findBounds(key);

        return find ? [find] : [];
      }

      const bounds = overlays.viewBounds();

      return bounds && !coversPage(overlays.current()) ? [bounds] : [];
    },
    views,
    edge: scrollEdges.of,
    log,
  });

  log("swipe-gestures-ready", {
    trackingEnabled: gestures.isTrackingEnabled(),
  });
};
