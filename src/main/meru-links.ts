import type { App } from "#core/apps.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import { messageHash } from "#core/meru-link.ts";
import type { MeruLinkTarget } from "#core/meru-link.ts";
import type { State } from "#core/state.ts";
import type { WindowOpenRoute } from "#core/window-open.ts";

export interface MeruLinkDeps {
  state: () => State;
  /** The address the profile's feed names, once it has been read. */
  addressOf: (profileId: string) => string | undefined;
  /**
   * Settles once each profile whose mail is checked has read its feed, or
   * after a poll's time, since a link that starts Meru comes before any.
   */
  addressesRead: () => Promise<unknown>;
  /**
   * Takes the profile's Gmail to `hash` and brings its window forward, as a
   * notification's click does.
   */
  showInGmail: (profileId: string, hash: string) => Promise<unknown>;
  /** How a window of a page of no app would be routed, in the profile. */
  route: (profileId: string, url: string) => WindowOpenRoute;
  /**
   * Sends `url` to the profile's links tab for `app`, which loads and shows
   * it; whether the profile has one.
   */
  takeLink: (profileId: string, app: App, url: string) => boolean;
  /** Opens `url` in a tab of `app`, selected, the profile and its window shown. */
  openTab: (profileId: string, app: App, url: string) => Promise<unknown>;
  /** Tells the person no profile's address matches the link's. */
  unknownAccount: () => void;
  /** Tells the person the link opens nothing. */
  cannotOpen: () => void;
  log: Log;
}

/**
 * Carries out a `meru://` or web link from outside Meru, which
 * `readIncomingLink` has already held to a message or a page an app lists: it
 * picks a profile and shows the message, or the page in a tab of its app. The
 * route a window of a page of no app would take is asked again, and any but
 * a tab refused, so nothing a link names can add a profile, open a window,
 * start a download or leave for the browser.
 */
export const createMeruLinks = ({
  state,
  addressOf,
  addressesRead,
  showInGmail,
  route,
  takeLink,
  openTab,
  unknownAccount,
  cannotOpen,
  log,
}: MeruLinkDeps) => {
  /** The profile the link is for: by its address, else the selected one. */
  const profileFor = async (address: string | undefined) => {
    if (address === undefined) {
      return state().selectedProfileId;
    }

    await addressesRead();

    // Only a polled profile has an address, so one turned off never matches.
    const named = state().profiles.find(
      (profile) => addressOf(profile.id)?.toLowerCase() === address
    );

    if (!named) {
      log("meru-link-refused", { reason: "unknown-account" });
      unknownAccount();
    }

    return named?.id;
  };

  return async (link: MeruLinkTarget) => {
    const profileId = await profileFor(link.address);

    if (profileId === undefined) {
      return;
    }

    if (link.kind === "message") {
      await showInGmail(profileId, messageHash(link.messageId));

      return;
    }

    const routed = route(profileId, link.url);

    if (routed.kind === "tab") {
      if (!takeLink(profileId, routed.app, link.url)) {
        await openTab(profileId, routed.app, link.url);
      }
    } else {
      log("meru-link-refused", {
        reason: scrub.token(routed.kind),
        url: scrub.host(link.url),
      });
      cannotOpen();
    }
  };
};
