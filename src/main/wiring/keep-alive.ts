import { ROTATING_COOKIE } from "#core/keep-alive.ts";
import type { KeepAliveTiming } from "#core/keep-alive.ts";
import type { Log } from "#core/log.ts";
import type { PermissionAsk } from "#core/permissions.ts";
import { keptAliveProfileIds } from "#core/state.ts";
import type { createAppLifecycle } from "#platform/app.ts";
import { createKeepAlivePages } from "#platform/keep-alive.ts";
import type { createNetwork } from "#platform/network.ts";
import type { createSessions } from "#platform/sessions.ts";

import type { ContentBlocker } from "../content-blocker.ts";
import { createKeepAlive } from "../keep-alive.ts";
import type { MailPoller } from "../mail.ts";
import type { Profiles } from "../profiles.ts";
import type { SettingsStore } from "../settings.ts";
import type { createTabViews } from "../tab-views.ts";

/**
 * The keep-alive of each profile's Google sign-in, following the profiles,
 * the views and Keep sleeping profiles signed in, and stopped as the app
 * quits.
 */
export const wireKeepAlive = ({
  allowsInSession,
  lifecycle,
  sessions,
  contentBlocker,
  network,
  profiles,
  views,
  mail,
  settings,
  keepAliveUrl,
  keepAliveTiming,
  log,
}: {
  /** What the partition's session answers its permission asks with. */
  allowsInSession: (
    partition: string
  ) => (ask: PermissionAsk, request: boolean) => boolean;
  lifecycle: ReturnType<typeof createAppLifecycle>;
  sessions: ReturnType<typeof createSessions>;
  contentBlocker: ContentBlocker;
  network: ReturnType<typeof createNetwork>;
  profiles: Profiles;
  views: ReturnType<typeof createTabViews>;
  mail: MailPoller;
  settings: Pick<SettingsStore, "get" | "onChange">;
  keepAliveUrl: string;
  keepAliveTiming: KeepAliveTiming;
  log: Log;
}) => {
  const keepAlive = createKeepAlive({
    pages: createKeepAlivePages(),
    profileIds: () => keptAliveProfileIds(profiles.get()),
    hasView: views.hasView,
    signedOut: (profileId) => mail.mail(profileId).status === "signedOut",
    isOnline: network.isOnline,
    enabled: () => settings.get("keepSignedIn"),
    prepareSession: (partition) => {
      sessions.guard(partition, allowsInSession(partition));
      contentBlocker.prepare(partition);
    },
    url: keepAliveUrl,
    cookie: ROTATING_COOKIE,
    timing: keepAliveTiming,
    now: Date.now,
    log,
  });

  // After the views, so a profile given one closes its keep-alive.
  profiles.onChange(keepAlive.follow);
  views.onChange(keepAlive.follow);
  settings.onChange("keepSignedIn", keepAlive.follow);
  lifecycle.onBeforeQuit(keepAlive.dispose);
};
