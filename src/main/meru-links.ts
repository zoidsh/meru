import type { App } from "#core/apps.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import { messageHash } from "#core/meru-link.ts";
import type { MeruLinkTarget } from "#core/meru-link.ts";
import { enabledProfiles } from "#core/state.ts";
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
  /** Opens `url` in a tab of `app`, selected, the profile and its window shown. */
  openTab: (profileId: string, app: App, url: string) => Promise<unknown>;
  /** The default browser, which holds a link while Meru is it. */
  openInBrowser: (url: string) => Promise<unknown>;
  /** Tells the person no profile is signed in to the link's account. */
  unknownAccount: () => void;
  log: Log;
}

/**
 * Carries out a `meru://` or web link from outside Meru. A link can pick a
 * profile, show one of its messages and open a URL of a Google app in a
 * tab, as a link clicked in a page of no app is routed; it can never add a
 * profile, open a window or start a download, since a link is anyone's.
 */
export const createMeruLinks = ({
  state,
  addressOf,
  addressesRead,
  showInGmail,
  route,
  openTab,
  openInBrowser,
  unknownAccount,
  log,
}: MeruLinkDeps) => {
  /** The profile the link is for: by its address, else the selected one. */
  const profileFor = async (address: string | undefined) => {
    if (address === undefined) {
      const current = state();

      return enabledProfiles(current).find(
        (profile) => profile.id === current.selectedProfileId
      )?.id;
    }

    await addressesRead();

    const current = state();
    const named = current.profiles.find(
      (profile) => addressOf(profile.id)?.toLowerCase() === address
    );

    if (!named) {
      log("meru-link-refused", { reason: "unknown-account" });
      unknownAccount();

      return;
    }

    // Turned off, it shows nothing, as a notification's click.
    return enabledProfiles(current).some((profile) => profile.id === named.id)
      ? named.id
      : undefined;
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
      await openTab(profileId, routed.app, link.url);
    } else if (routed.kind === "system-browser") {
      await openInBrowser(routed.url);
    } else {
      log("meru-link-refused", {
        reason: scrub.token(routed.kind),
        url: scrub.host(link.url),
      });
    }
  };
};
