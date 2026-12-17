import type { App } from "#core/apps.ts";
import type { Log } from "#core/log.ts";
import type { createAppLifecycle } from "#platform/app.ts";

import type { Focus } from "../focus.ts";
import { createMeetCall } from "../meet-call.ts";
import type { Profiles } from "../profiles.ts";
import type { createTabViews } from "../tab-views.ts";
import { displayAwake, globalShortcuts } from "./test-build.ts";

/**
 * Meet's global microphone and camera keys and the display kept awake while
 * any Meet tab has a page, following the tabs, their pages and the focus of
 * a tab's own window, and let go as the app quits.
 */
export const wireMeetCall = ({
  lifecycle,
  apps,
  profiles,
  views,
  focus,
  background,
  log,
}: {
  lifecycle: ReturnType<typeof createAppLifecycle>;
  apps: readonly App[];
  profiles: Profiles;
  views: ReturnType<typeof createTabViews>;
  focus: Pick<Focus, "focused" | "onFocused">;
  background: boolean;
  log: Log;
}) => {
  const meet = createMeetCall({
    apps,
    state: profiles.get,
    pageUrl: (key) => views.page(key)?.url,
    evaluate: views.evaluate,
    shortcuts: globalShortcuts(background, log),
    display: displayAwake(background, log),
    log,
  });

  profiles.onChange(meet.follow);
  views.onChange(meet.follow);
  focus.onFocused(() => {
    const target = focus.focused();

    if (target?.kind === "window") {
      meet.focused(target.key);
    }
  });
  lifecycle.onBeforeQuit(meet.dispose);
  meet.follow();
};
