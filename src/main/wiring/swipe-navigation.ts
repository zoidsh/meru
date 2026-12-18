import { coversPage } from "#core/overlay.ts";

import type { Overlays } from "../overlay.ts";
import type { OwnWindows } from "../own-windows.ts";
import type { createShellWindow } from "../shell-window.ts";
import { createSwipeNavigation } from "../swipe-navigation.ts";
import type { createTabViews } from "../tab-views.ts";

/** Back and Forward on macOS's navigation swipe over the main window or a tab's own. */
export const wireSwipeNavigation = ({
  shell,
  ownWindows,
  views,
  overlays,
}: {
  shell: ReturnType<typeof createShellWindow>;
  ownWindows: Pick<OwnWindows, "onSwipe" | "cardContentsId">;
  views: Pick<
    ReturnType<typeof createTabViews>,
    "navigation" | "goBack" | "goForward"
  >;
  overlays: Pick<Overlays, "current">;
}) => {
  createSwipeNavigation({
    mainWindow: shell.window,
    ownWindows,
    views,
    covered: (key) =>
      key === undefined
        ? coversPage(overlays.current())
        : ownWindows.cardContentsId(key) !== undefined,
  });
};
