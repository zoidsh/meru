import type { App, AppOpening } from "#core/apps.ts";
import type { Log } from "#core/log.ts";

import { createClosedTabs } from "../closed-tabs.ts";
import type { Downloads } from "../downloads.ts";
import type { Entitlement } from "../entitlement.ts";
import type { Overlays } from "../overlay.ts";
import type { Profiles } from "../profiles.ts";
import type { createShellWindow } from "../shell-window.ts";
import type { createTabViews } from "../tab-views.ts";
import { revealWindow } from "../windows.ts";

/**
 * Each profile's recently closed tabs, which Reopen Closed Tab brings back
 * into the main window, closing what covers its page first.
 */
export const wireClosedTabs = ({
  apps,
  appOpening,
  newId,
  background,
  shell,
  profiles,
  views,
  overlays,
  downloads,
  entitlement,
  revealGmail,
  log,
}: {
  apps: readonly App[];
  appOpening: (profileId: string) => AppOpening;
  newId: () => string;
  background: boolean;
  shell: ReturnType<typeof createShellWindow>;
  profiles: Profiles;
  views: ReturnType<typeof createTabViews>;
  overlays: Overlays;
  downloads: Pick<Downloads, "setOpen">;
  entitlement: Pick<Entitlement, "can">;
  revealGmail: (profileId: string) => void;
  log: Log;
}) =>
  createClosedTabs({
    profiles,
    views,
    apps,
    canUseApps: () => entitlement.can("workspaceApps"),
    appOpening,
    newId,
    // A toast, a card or a question stays, as a change of tab leaves them.
    closeCovering: () => {
      const open = overlays.current()?.kind;

      if (open === "downloads") {
        downloads.setOpen(false);
      } else if (
        open === "inbox" ||
        open === "open-app" ||
        open === "saved-searches"
      ) {
        overlays.close();
      }
    },
    revealMain: () => {
      revealWindow(shell.window, background);
    },
    revealGmail,
    log,
  });
