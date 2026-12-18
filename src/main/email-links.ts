import type { Capability } from "#core/entitlement.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import { composeUrl } from "#core/mailto.ts";
import type {
  IncomingLink,
  MeruLinkTarget,
  RefusedReason,
} from "#core/meru-link.ts";
import type { Platform } from "#core/platform.ts";
import {
  enabledProfiles,
  GMAIL_TAB_ID,
  knownTabs,
  profilePartition,
} from "#core/state.ts";
import type { State } from "#core/state.ts";
import type { TabKey } from "#core/tabs.ts";
import type { WindowOpenAsk } from "#core/window-open.ts";
import type {
  SessionWindow,
  SessionWindowOptions,
  WindowOpenAnswer,
} from "#platform/content-view.ts";

import type { SenderRegistry } from "./senders.ts";
import { windowIcon } from "./windows.ts";

/** Asks which of `profileIds`, in that order, writes; the one picked, if any. */
export type AskProfile = (
  profileIds: readonly string[]
) => Promise<string | undefined>;

/**
 * Which profile writes an email: the one enabled profile, or the one the
 * person picks of them, in the titlebar's order; none when they cancel or
 * none is enabled.
 */
export const chooseProfile = (
  state: State,
  ask: AskProfile
): Promise<string | undefined> => {
  const profiles = enabledProfiles(state);

  if (profiles.length <= 1) {
    return Promise.resolve(profiles[0]?.id);
  }

  return ask(profiles.map((profile) => profile.id));
};

export const MAX_WAITING_LINKS = 10;

/**
 * The links the system hands Meru, from a click anywhere on the computer,
 * received from the start of the run. Those that come before main can act
 * are held, in order, until `start` gives it what answers them; then each is
 * answered in turn, so only one question shows at a time. At most
 * `MAX_WAITING_LINKS` wait, so another app sending links in a loop cannot
 * stack questions or windows without end.
 */
export const createIncomingLinks = ({ log }: { log: Log }) => {
  const held: string[] = [];
  let answer: ((url: string) => Promise<void>) | undefined;
  let turn = Promise.resolve();
  let waiting = 0;

  const take = (url: string, answerWith: (url: string) => Promise<void>) => {
    const before = turn;

    turn = (async () => {
      await before;

      try {
        await answerWith(url);
      } catch (error) {
        log("incoming-link-failed", { code: scrub.code(error) });
      } finally {
        waiting -= 1;
      }
    })();
  };

  return {
    receive: (url: string) => {
      if (waiting >= MAX_WAITING_LINKS) {
        log("incoming-link-dropped", { waiting });

        return;
      }

      waiting += 1;

      if (answer) {
        take(url, answer);
      } else {
        held.push(url);
      }
    },
    /** Answers the links held so far, in order, and each later one as it comes. */
    start: (answerWith: (url: string) => Promise<void>) => {
      if (answer) {
        return;
      }

      answer = answerWith;

      for (const url of held.splice(0)) {
        take(url, answerWith);
      }
    },
  };
};

/**
 * The toast that refuses a link: Meru Pro's for a link of its kind, or the
 * one for a link that names a page Meru does not open.
 */
export type LinkRefusal =
  | "email-links-pro"
  | "meru-links-pro"
  | "web-links-pro"
  | "link-refused";

/**
 * Why a well-formed link names nothing Meru opens, which the person is told
 * of; a link that is not one, such as a malformed `meru://` link, is only
 * logged.
 */
const TOLD: ReadonlySet<RefusedReason> = new Set([
  "not-google-app",
  "not-app-path",
]);

/**
 * What answers an incoming link, as `read` reads it: a `mailto:` link opens
 * a compose window in the profile the person picks, a `meru://` or web link
 * goes to `open`, and anything else is dropped with a log line naming its
 * scheme or site and why, the person told when it names a page Meru does
 * not open. Without the Meru Pro each kind needs, as in v3, it is refused,
 * which the person is told of. No other part of a link is logged or kept.
 */
export const answerIncomingLink =
  ({
    can,
    read,
    state,
    ask,
    compose,
    open,
    refuse,
    log,
  }: {
    can: (capability: Capability) => boolean;
    read: (url: string) => IncomingLink;
    state: () => State;
    ask: AskProfile;
    compose: (profileId: string, mailto: string) => void;
    open: (link: MeruLinkTarget) => Promise<unknown>;
    /** Tells the person the link needs Meru Pro, or opens nothing. */
    refuse: (toast: LinkRefusal) => void;
    log: Log;
  }) =>
  async (url: string) => {
    const link = read(url);

    if (link.kind === "refused") {
      log("incoming-link-refused", {
        url: scrub.host(url),
        reason: scrub.token(link.reason),
      });

      if (TOLD.has(link.reason)) {
        refuse("link-refused");
      }

      return;
    }

    if (link.kind !== "mailto") {
      const web = link.kind === "open" && link.web;

      if (can(web ? "incomingLinks" : "messageLink")) {
        await open(link);
      } else {
        refuse(web ? "web-links-pro" : "meru-links-pro");
      }

      return;
    }

    if (!can("incomingLinks")) {
      refuse("email-links-pro");

      return;
    }

    const profileId = await chooseProfile(state(), ask);

    if (profileId !== undefined) {
      compose(profileId, url);
    }
  };

/**
 * The compose windows email links open, each in its profile's session and
 * answered as a window of the profile's Gmail tab, whether that tab has a
 * page or sleeps. One closes by itself, as Gmail closes it after a discard,
 * or with its profile, removed or turned off; sleep leaves it. Nothing of
 * one is stored, so none comes back at the next launch.
 */
export const createComposeWindows = ({
  openWindow,
  prepareSession,
  windowOpening,
  windowZoom,
  senders,
  state,
  gmailHome,
  preload,
  background,
  platform,
  handleWindowKey,
  onWheelZoom,
  onWindowNavigated,
  log,
}: {
  openWindow: (options: SessionWindowOptions) => SessionWindow;
  /** Readies the profile's session as before any page of it loads. */
  prepareSession: (partition: string) => void;
  windowOpening: {
    onWindowOpen: (
      key: TabKey,
      url: string,
      asked?: WindowOpenAsk
    ) => WindowOpenAnswer;
    onChildNavigation: (key: TabKey, url: string) => "allow" | "deny";
  };
  /** The factor of a window of the profile at `url`, its own included. */
  windowZoom: (profileId: string, url: string) => number;
  senders: Pick<SenderRegistry, "register">;
  state: () => State;
  gmailHome: string;
  /** Gmail's preload, which the compose window's own page gets. */
  preload?: string;
  background: boolean;
  /** Where the icon of the window, and of each it opens, comes from. */
  platform: Platform;
  /** Runs the zoom or command a key in the window, or one it opens, is. */
  handleWindowKey: SessionWindowOptions["onWindowKey"];
  /** Zooms what the window, or one it opens, shows, for Ctrl with the wheel. */
  onWheelZoom: SessionWindowOptions["onWheelZoom"];
  /** Told as the window, or one it opens, loads a new document. */
  onWindowNavigated: SessionWindowOptions["onWindowNavigated"];
  log: Log;
}) => {
  const open = new Map<SessionWindow, string>();
  const icon = windowIcon(platform);

  const gmailTabOf = (profileId: string): TabKey | undefined => {
    const profile = enabledProfiles(state()).find(
      (candidate) => candidate.id === profileId
    );

    if (!profile) {
      return;
    }

    const tab = knownTabs(profile).find(
      (candidate) => candidate.app === "gmail"
    );

    return { profileId, tabId: tab?.id ?? GMAIL_TAB_ID };
  };

  return {
    open: (profileId: string, mailto: string) => {
      const key = gmailTabOf(profileId);

      if (!key) {
        log("compose-window-refused", { reason: "no-profile" });

        return;
      }

      const partition = profilePartition(profileId);

      prepareSession(partition);

      const window = openWindow({
        partition,
        ...(preload !== undefined && { preload }),
        url: composeUrl(gmailHome, mailto),
        background,
        ...(icon !== undefined && { windowIcon: icon }),
        childZoomFactor: (url) => windowZoom(profileId, url),
        onWindowKey: handleWindowKey,
        onWheelZoom,
        onWindowNavigated,
        onWindowOpen: (url, asked) =>
          windowOpening.onWindowOpen(key, url, asked),
        onChildNavigation: (url) => windowOpening.onChildNavigation(key, url),
        onWebContents: (webContentsId, _kind, openedAt) =>
          senders.register(webContentsId, {
            role: "child-window",
            ...key,
            ...(openedAt !== undefined && { openedAt }),
          }),
        // Never called before `openWindow` returns.
        onClosed: () => {
          // oxlint-disable-next-line no-use-before-define -- closed only once open
          open.delete(window);
        },
      });
      open.set(window, profileId);
    },
    /** Closes the windows of each profile removed or turned off. */
    follow: (current: State) => {
      const kept = new Set(
        enabledProfiles(current).map((profile) => profile.id)
      );

      for (const [window, profileId] of open) {
        if (!kept.has(profileId)) {
          open.delete(window);
          window.close();
        }
      }
    },
  };
};
