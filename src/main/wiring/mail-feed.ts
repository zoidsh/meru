import { findApp } from "#core/apps.ts";
import type { App } from "#core/apps.ts";
import { FEED_PATH, feedOutcome, inboxLabel } from "#core/feed.ts";
import type { Log } from "#core/log.ts";
import { hasTabbedInbox, mailPolls, profilePartition } from "#core/state.ts";
import type { State } from "#core/state.ts";
import { findTab } from "#core/tabs.ts";
import type { TabKey } from "#core/tabs.ts";
import { createNetwork } from "#platform/network.ts";
import { createPower } from "#platform/power.ts";
import type { createSessions } from "#platform/sessions.ts";

import type { createDoNotDisturb } from "../do-not-disturb.ts";
import { createInboxTypes } from "../inbox-types.ts";
import { createMailPoller } from "../mail.ts";
import type { Profiles } from "../profiles.ts";
import type { SettingsStore } from "../settings.ts";
import type { Sleep } from "../sleep.ts";
import { exposePollAllToSuite } from "./test-build.ts";

/**
 * Gmail's feed for each profile, polled as the profiles, the network and
 * sleep allow, with what it learns of each profile's inbox tabs.
 */
export const wireMailFeed = ({
  apps,
  sessions,
  profiles,
  settings,
  doNotDisturb,
  sleep,
  log,
}: {
  apps: readonly App[];
  sessions: ReturnType<typeof createSessions>;
  profiles: Profiles;
  settings: SettingsStore;
  doNotDisturb: ReturnType<typeof createDoNotDisturb>;
  sleep: Pick<Sleep, "asleep">;
  log: Log;
}) => {
  const network = createNetwork();
  const gmail = findApp(apps, "gmail");
  const gmailHome = gmail?.home ?? "";
  // The registry's Gmail, or the suite's stand-in for it.
  const gmailOrigin = gmail && new URL(gmail.home).origin;
  const feedUrl = gmailOrigin && `${gmailOrigin}${FEED_PATH}`;
  const isGmailTab = (key: TabKey) =>
    findTab(profiles.get(), key)?.app === "gmail";
  const inboxTypes = createInboxTypes({
    gmailOrigin,
    isGmailTab,
    isTabbed: (profileId) => hasTabbedInbox(profiles.get(), profileId),
    setTabbed: profiles.setTabbedInbox,
    // The badge follows at once rather than at the next poll.
    // oxlint-disable-next-line no-use-before-define -- the poller reads what this learns
    onChange: (profileId) => mail.poke(profileId),
    log,
  });
  const mail = createMailPoller({
    inboxLabel: (profileId) =>
      inboxLabel(
        hasTabbedInbox(profiles.get(), profileId),
        settings.get("inboxCategories", profileId)
      ),
    fetchFeed: async (profileId, signal, label) => {
      if (!feedUrl) {
        return { kind: "failed", reason: "no Gmail" };
      }

      return feedOutcome(
        await sessions.get(
          profilePartition(profileId),
          label === undefined ? feedUrl : `${feedUrl}/${label}`,
          signal
        )
      );
    },
    isOnline: network.isOnline,
    asleep: sleep.asleep,
    log,
  });
  const pollProfiles = (current: State) => {
    const { profileIds, unchecked } = mailPolls(current);

    mail.reconcile(profileIds, unchecked);
  };

  // A removed profile's polling stops here, before its data is cleared.
  profiles.onChange(pollProfiles);
  // The count follows a change of categories at once rather than at the next poll.
  settings.onChange("inboxCategories", mail.pokeAll);
  network.onOnline(mail.pokeAll);

  const power = createPower();

  // The sleep's own resume listener, wired first, has already forgotten what
  // each profile had seen, so this resync is read as a launch's first poll.
  power.onResume(mail.pokeAll);
  exposePollAllToSuite(mail.pokeAll);
  power.onResume(doNotDisturb.resume);

  return {
    network,
    gmail,
    gmailHome,
    gmailOrigin,
    isGmailTab,
    inboxTypes,
    mail,
    pollProfiles,
    power,
  };
};
