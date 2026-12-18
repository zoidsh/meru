import type { KeyInput } from "#core/accelerator.ts";
import type { App } from "#core/apps.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import { incomingUrlsOf } from "#core/mailto.ts";
import { readIncomingLink } from "#core/meru-link.ts";
import type { MeruLinkTarget } from "#core/meru-link.ts";
import type { Platform } from "#core/platform.ts";
import type { AppLifecycle } from "#platform/app.ts";
import { openSessionWindow } from "#platform/content-view.ts";

import {
  answerIncomingLink,
  createComposeWindows,
  createIncomingLinks,
} from "../email-links.ts";
import type { Entitlement } from "../entitlement.ts";
import type { Overlays } from "../overlay.ts";
import type { ProfileQuestion } from "../profile-question.ts";
import type { Profiles } from "../profiles.ts";
import type { SenderRegistry } from "../senders.ts";
import type { createShellWindow } from "../shell-window.ts";
import type { createTabViews } from "../tab-views.ts";
import { revealWindow } from "../windows.ts";
import { registerMailHandler } from "./test-build.ts";

/**
 * Listens for the links the system hands Meru from the start of the run,
 * before `ready`, so the one that launches it is not lost: macOS's
 * `open-url`, and the links in this launch's and a second launch's
 * arguments. They wait until `answerLinks` is wired.
 */
export const receiveLinks = (
  lifecycle: Pick<
    AppLifecycle,
    "onOpenUrl" | "onSecondInstance" | "launchArgv"
  >,
  log: Log
) => {
  const incoming = createIncomingLinks({ log });

  lifecycle.onOpenUrl(incoming.receive);

  for (const url of incomingUrlsOf(lifecycle.launchArgv)) {
    incoming.receive(url);
  }

  lifecycle.onSecondInstance((argv) => {
    for (const url of incomingUrlsOf(argv)) {
      incoming.receive(url);
    }
  });

  return incoming;
};

/**
 * On Windows, lets Default apps offer the installed Meru for email and web links,
 * written again at each launch; no other build or system writes anything.
 */
export const registerAsMailApp = async (
  platform: Platform,
  userDataPath: string,
  log: Log
) => {
  try {
    await registerMailHandler(platform, userDataPath);
  } catch (error) {
    log("mail-app-register-failed", { code: scrub.code(error) });
  }
};

/**
 * The compose windows of email links and of Contact support, each closed with
 * its profile.
 */
export const wireComposeWindows = ({
  background,
  platform,
  handleWindowKey,
  onWheelZoom,
  onWindowNavigated,
  profiles,
  views,
  senders,
  prepareSession,
  gmailHome,
  preload,
  log,
}: {
  background: boolean;
  platform: Platform;
  /** Runs the zoom or command a key in the window is, as in a pop-out. */
  handleWindowKey: (input: KeyInput, from: number) => boolean;
  /** Zooms what the window shows, for Ctrl with the wheel. */
  onWheelZoom: (change: "in" | "out", from: number) => void;
  /** Told as the window loads a new document. */
  onWindowNavigated: () => void;
  profiles: Pick<Profiles, "get" | "onChange">;
  views: Pick<
    ReturnType<typeof createTabViews>,
    "windowOpening" | "windowZoom"
  >;
  senders: Pick<SenderRegistry, "register">;
  prepareSession: (partition: string) => void;
  gmailHome: string;
  preload: string | undefined;
  log: Log;
}) => {
  const composeWindows = createComposeWindows({
    openWindow: openSessionWindow,
    prepareSession,
    windowOpening: views.windowOpening,
    windowZoom: views.windowZoom,
    senders,
    state: profiles.get,
    gmailHome,
    ...(preload !== undefined && { preload }),
    background,
    platform,
    handleWindowKey,
    onWheelZoom,
    onWindowNavigated,
    log,
  });

  profiles.onChange(composeWindows.follow);

  return composeWindows;
};

/**
 * Answers the links the system hands Meru once the main window's overlay
 * can show, the ones held first: an email link with a compose window in the
 * profile the person picks in the main window, shown for the question; a
 * Meru link or web link with what `open` does; or, without Meru Pro, a
 * toast there.
 */
export const answerLinks = ({
  incoming,
  background,
  shell,
  profiles,
  entitlement,
  overlays,
  composeWindows,
  question,
  apps,
  open,
  log,
}: {
  incoming: ReturnType<typeof receiveLinks>;
  background: boolean;
  shell: ReturnType<typeof createShellWindow>;
  profiles: Pick<Profiles, "get">;
  entitlement: Pick<Entitlement, "can">;
  overlays: Pick<Overlays, "open" | "hasView" | "onChange">;
  composeWindows: Pick<ReturnType<typeof wireComposeWindows>, "open">;
  question: Pick<ProfileQuestion, "ask">;
  /** The apps a link may open a tab of, as they are now. */
  apps: () => readonly App[];
  open: (link: MeruLinkTarget) => Promise<unknown>;
  log: Log;
}) => {
  const answer = answerIncomingLink({
    can: entitlement.can,
    read: (url) => readIncomingLink(url, apps()),
    state: profiles.get,
    ask: (profileIds) => {
      revealWindow(shell.window, background);

      return question.ask(profileIds);
    },
    compose: composeWindows.open,
    open,
    refuse: (message) => {
      revealWindow(shell.window, background);
      overlays.open({ kind: "toast", message });
    },
    log,
  });

  // Once the shell's overlay document is there, so the question and the
  // toast that refuses a link have somewhere to show.
  const start = () => {
    if (overlays.hasView()) {
      incoming.start(answer);
    }
  };

  overlays.onChange(start);
  start();
};
