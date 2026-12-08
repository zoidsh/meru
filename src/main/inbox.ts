import type { ShellState } from "#contract/shell.ts";
import type { FeedOutcome } from "#core/feed.ts";
import { afterPoll, iconSenders, inboxKey, inboxRows } from "#core/inbox.ts";
import type { PendingAction } from "#core/inbox.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import type { ActionOutcome, MailAction } from "#core/mail-actions.ts";
import { messageUrl } from "#core/notifications.ts";
import { senderDomain } from "#core/sender-icons.ts";
import { enabledProfiles } from "#core/state.ts";
import type { State } from "#core/state.ts";

import type { MailPoller } from "./mail.ts";
import { profileDisplayName } from "./profile-copy.ts";

export interface InboxDeps {
  mail: Pick<MailPoller, "mail" | "entries">;
  /** Runs an action through the profile's session; never rejects. */
  run: (
    profileId: string,
    action: MailAction,
    messageId: string
  ) => Promise<ActionOutcome>;
  /** Shows `url` in the profile's Gmail tab and selects the profile. */
  open: (profileId: string, url: string) => Promise<void>;
  /** Gmail's inbox, which a message opens at when its link is not Gmail's. */
  inbox: string;
  /** Whether the profile's mail is listed, read each time the inbox is drawn. */
  includes: (profileId: string) => boolean;
  /** Main's state when the inbox starts following it. */
  initial: State;
  /** The overlay it shows in, which keeps whether it is open. */
  overlay: {
    isOpen: () => boolean;
    open: () => void;
    close: () => void;
  };
  /** The entitlement's `can("unifiedInbox")`, asked at each open and change; always when absent. */
  allowed?: () => boolean;
  /**
   * The icons of the senders' domains as `data:` URLs, or `null` while Show
   * sender icons is off; asked each time the inbox is drawn. None when absent.
   */
  senderIcons?: (domains: readonly string[]) => Record<string, string> | null;
  now?: () => number;
  log: Log;
}

type Notice = ShellState["inbox"]["notice"];

const CLOSED: ShellState["inbox"] = {
  open: false,
  profiles: [],
  rows: [],
  senderIcons: null,
  notice: null,
};

/** The inbox is for more than one profile, as v3's is. */
const hasProfilesToUnify = (state: State) => enabledProfiles(state).length > 1;

/**
 * The unified inbox, an overlay: the rows it shows,
 * and the actions started from it. A row an action is running on, or has
 * just run on, is hidden until a poll that started after the action ended
 * says what the feed lists; one whose action failed comes back with a
 * notice. Only listed messages of a profile whose feed reads can be opened
 * or acted on, whatever the shell asks.
 */
export const createInbox = ({
  mail,
  run,
  open,
  inbox,
  includes,
  initial,
  overlay,
  allowed = () => true,
  senderIcons = () => null,
  now = Date.now,
  log,
}: InboxDeps) => {
  const inboxAvailable = (state: State) =>
    allowed() && hasProfilesToUnify(state);
  const listeners = new Set<() => void>();
  let state = initial;
  let notice: Notice = null;
  let pending = new Map<string, PendingAction>();

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const isOpen = () => overlay.isOpen();

  const close = () => {
    if (isOpen()) {
      overlay.close();
    }
  };

  /** The listed profiles whose mail the inbox shows. */
  const included = () =>
    enabledProfiles(state).filter((profile) => includes(profile.id));

  /** The entry, if the profile's mail is shown and its feed lists the message. */
  const listed = (profileId: string, messageId: string) =>
    included().some((profile) => profile.id === profileId) &&
    mail.mail(profileId).status === "ok"
      ? mail.entries(profileId).find((entry) => entry.id === messageId)
      : undefined;

  return {
    isOpen,
    setOpen: (next: boolean) => {
      if (!next) {
        close();

        return;
      }

      if (isOpen()) {
        return;
      }

      if (!inboxAvailable(state)) {
        log("inbox-refused", { reason: "unavailable" });

        return;
      }

      notice = null;
      overlay.open();
    },
    /** The shell's `inbox` slice; nothing of any mail while it is closed. */
    shellSlice: (): ShellState["inbox"] => {
      if (!isOpen()) {
        return CLOSED;
      }

      const profiles = included().map((profile) => {
        const { status, unreadCount } = mail.mail(profile.id);

        return {
          id: profile.id,
          name: profileDisplayName(profile),
          status,
          unreadCount,
          listed: status === "ok" ? mail.entries(profile.id).length : 0,
        };
      });

      const rows = inboxRows(
        profiles
          .filter((profile) => profile.status === "ok")
          .map((profile) => ({
            id: profile.id,
            entries: mail.entries(profile.id),
          })),
        new Set(pending.keys())
      );
      const domains = new Set(
        rows.flatMap((row) =>
          iconSenders(row).flatMap(({ address }) => senderDomain(address) ?? [])
        )
      );

      return {
        open: true,
        profiles,
        rows,
        senderIcons: senderIcons([...domains]),
        notice,
      };
    },
    openMessage: async (profileId: string, messageId: string) => {
      const entry = isOpen() ? listed(profileId, messageId) : undefined;

      if (!entry) {
        log("inbox-message-refused", {
          profile: scrub.profile(profileId),
          reason: "not-listed",
        });

        return;
      }

      // Which closes the inbox, as every request to show a profile does.
      await open(profileId, messageUrl(entry.link, inbox));
    },
    runAction: async (
      profileId: string,
      messageId: string,
      action: MailAction
    ) => {
      const key = inboxKey(profileId, messageId);

      if (!isOpen() || pending.has(key) || !listed(profileId, messageId)) {
        log("inbox-message-refused", {
          profile: scrub.profile(profileId),
          action,
          reason: "not-offered",
        });

        return;
      }

      pending.set(key, { phase: "running", profileId });
      notice = null;
      notify();

      const outcome = await run(profileId, action, messageId);

      // Its profile was removed meanwhile.
      if (!pending.has(key)) {
        return;
      }

      if (outcome.kind === "ok") {
        pending.set(key, { phase: "done", profileId, at: now() });

        return;
      }

      pending.delete(key);

      // A failure that lands after a close is not told on the next open.
      if (isOpen()) {
        notice = {
          action,
          profileId,
          reason: outcome.kind === "signedOut" ? "signedOut" : "failed",
        };
      }

      notify();
    },
    /** Told as each poll ends, which may confirm or give back hidden rows. */
    polled: (profileId: string, outcome: FeedOutcome, startedAt: number) => {
      if (outcome.kind !== "failed") {
        pending = afterPoll(
          pending,
          profileId,
          startedAt,
          new Set(
            outcome.kind === "feed"
              ? outcome.feed.entries.map((entry) => entry.id)
              : []
          )
        );
      }

      if (isOpen()) {
        notify();
      }
    },
    /**
     * Told of each change of main's state: one profile left closes it, and a
     * removed profile's actions are forgotten. Selecting is not followed:
     * each request that selects closes it itself, the selection unchanged
     * included.
     */
    follow: (next: State) => {
      const ids = new Set(next.profiles.map((profile) => profile.id));

      state = next;
      pending = new Map(
        [...pending].filter(([, action]) => ids.has(action.profileId))
      );

      if (notice && !ids.has(notice.profileId)) {
        notice = null;
      }

      if (!inboxAvailable(next)) {
        close();
      } else if (isOpen()) {
        notify();
      }
    },
    /** Told when which profiles it shows may have changed. */
    refresh: () => {
      if (isOpen()) {
        notify();
      }
    },
    onChange: (listener: () => void) => {
      listeners.add(listener);
    },
  };
};

export type Inbox = ReturnType<typeof createInbox>;
