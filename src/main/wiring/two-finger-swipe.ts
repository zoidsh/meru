import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import { parseSwipePreview } from "#core/swipe-gesture.ts";
import type { SwipeGestures } from "#platform/swipe-gesture.ts";
import { hostWindow } from "#platform/view-host.ts";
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

/**
 * Keeps the arrow bubble drawn over the main window's front page, as
 * `MERU_SWIPE_PREVIEW` (`left:0.5`) says, for a picture of it taken with
 * no trackpad; redrawn as the page is laid out again.
 */
const previewBubble = (
  value: string | undefined,
  gestures: SwipeGestures,
  host: ViewHost,
  pageAt: ReturnType<typeof createTabViews>["pageAt"]
) => {
  const preview = parseSwipePreview(value);

  if (!preview) {
    return;
  }

  const timer = setInterval(() => {
    const window = hostWindow(host);

    if (!window) {
      clearInterval(timer);

      return;
    }

    const [width = 0, height = 0] = window.getContentSize();
    // Right of the tab list, which the page's left edge leaves alone.
    const page = pageAt(host.hostId, { x: width * 0.75, y: height / 2 });

    if (page) {
      gestures.previewBubble(
        window.getNativeWindowHandle(),
        page.bounds,
        preview.direction,
        preview.progress
      );
    }
  }, 500);

  timer.unref();
};

/**
 * Back and Forward on macOS's two-finger swipe over a page of the main
 * window or a tab's own, while Swipe between pages is on.
 */
export const wireTwoFingerSwipe = ({
  log,
  load,
  windowIdOf,
  shell,
  ownWindows,
  views,
  overlays,
  scrollEdges,
  settings,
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
  /** Swipe between pages, which starts and stops the addon as it changes. */
  settings: {
    get: (key: "swipeNavigation") => boolean;
    onChange: (key: "swipeNavigation", listener: () => void) => void;
  };
}) => {
  let loaded: SwipeGestures | undefined;

  try {
    loaded = load();
  } catch (error) {
    log("swipe-gestures-unavailable", { error: scrub.error(error) });
  }

  exposeSwipeGesturesToSuite(loaded);

  if ((MERU_BUILD_MODE === "dev" || MERU_E2E_BUILD) && loaded) {
    previewBubble(
      process.env.MERU_SWIPE_PREVIEW,
      loaded,
      shell.window.host,
      views.pageAt
    );
  }

  const gestures = suiteSwipeGestures(loaded);

  if (!gestures) {
    return;
  }

  const swipe = createTwoFingerSwipe({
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

      return bounds ? [bounds] : [];
    },
    views,
    edge: scrollEdges.of,
    log,
  });

  const follow = () => {
    swipe.setEnabled(settings.get("swipeNavigation"));
  };

  follow();
  settings.onChange("swipeNavigation", follow);
  log("swipe-gestures-ready", {
    trackingEnabled: gestures.isTrackingEnabled(),
  });
};
