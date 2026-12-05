import type { FeedEntry, FeedOutcome } from "./feed.ts";

/** How many message ids a profile remembers, the oldest forgotten first. */
export const SEEN_LIMIT = 500;

/** More new messages than this in one poll are told as one notification. */
const MOST_TOLD_APART = 3;

/**
 * The ids of the messages a profile has been told of or found at its first
 * poll, oldest first, and the lower-cased address of the account whose feed
 * was last read, where a feed has named one; none until a poll since launch
 * or since signing out has read its feed.
 */
export type Seen =
  | { address: string | undefined; ids: readonly string[] }
  | undefined;

/**
 * What a poll leaves seen, and the messages in it to notify, oldest first.
 * The first feed read records what it lists and notifies nothing, as does a
 * feed of another account than the last, since a switch within one poll
 * interval shows no signed-out poll; a feed signed out of starts over, and a
 * failed poll changes nothing.
 */
export const takeNewMail = (
  seen: Seen,
  outcome: FeedOutcome
): { seen: Seen; fresh: FeedEntry[]; accountChanged: boolean } => {
  if (outcome.kind === "failed") {
    return { seen, fresh: [], accountChanged: false };
  }

  if (outcome.kind === "signedOut") {
    return { seen: undefined, fresh: [], accountChanged: false };
  }

  const fed = outcome.feed.address?.toLowerCase();
  const accountChanged =
    seen?.address !== undefined && fed !== undefined && fed !== seen.address;
  const before = accountChanged ? undefined : seen;
  const listed = new Map(
    outcome.feed.entries.toReversed().map((entry) => [entry.id, entry])
  );
  const fresh =
    before === undefined
      ? []
      : [...listed.values()].filter((entry) => !before.ids.includes(entry.id));

  return {
    seen: {
      address: fed ?? before?.address,
      // What the feed lists moves to the newest end, so it is forgotten last.
      ids: [
        ...(before?.ids ?? []).filter((id) => !listed.has(id)),
        ...listed.keys(),
      ].slice(-SEEN_LIMIT),
    },
    fresh,
    accountChanged,
  };
};

/** Which parts of a message a notification shows. */
export interface NotificationParts {
  sender: boolean;
  subject: boolean;
  summary: boolean;
}

/** The translated words a notification may need. */
export interface NotificationCopy {
  /** The title when the sender is left out. */
  newMessage: string;
  /** The title of the one notification for many messages. */
  newMessages: (count: number) => string;
}

export interface Notice {
  title: string;
  /** macOS shows the profile's name here. */
  subtitle?: string;
  body: string;
  /** The message's link as the feed gave it; none opens the inbox. */
  link?: string;
  /** The message the notification is for, which its actions act on; none for many. */
  messageId?: string;
}

export interface NoticeOptions {
  parts: NotificationParts;
  /** Given only when there is more than one profile. */
  profileName: string | undefined;
  /** Whether the system shows a subtitle, as macOS does. */
  hasSubtitle: boolean;
  copy: NotificationCopy;
}

/**
 * Places the profile's name, given only when there is more than one: in the
 * subtitle where the system shows one, else atop the body.
 */
export const withProfile = (
  title: string,
  lines: readonly string[],
  {
    profileName,
    hasSubtitle,
  }: Pick<NoticeOptions, "profileName" | "hasSubtitle">
): Pick<Notice, "title" | "subtitle" | "body"> => {
  if (profileName === undefined) {
    return { title, body: lines.join("\n") };
  }

  return hasSubtitle
    ? { title, subtitle: profileName, body: lines.join("\n") }
    : { title, body: [profileName, ...lines].join("\n") };
};

const titleOf = (entry: FeedEntry, { parts, copy }: NoticeOptions) =>
  parts.sender ? entry.senderName || entry.senderAddress : copy.newMessage;

/** What to show for a poll's new messages, oldest first. */
export const noticesFor = (
  fresh: readonly FeedEntry[],
  options: NoticeOptions
): Notice[] => {
  if (fresh.length > MOST_TOLD_APART) {
    return [withProfile(options.copy.newMessages(fresh.length), [], options)];
  }

  const { parts } = options;

  return fresh.map((entry) => ({
    ...withProfile(
      titleOf(entry, options),
      [
        parts.subject ? entry.subject : "",
        parts.summary ? entry.summary : "",
      ].filter((line) => line !== ""),
      options
    ),
    link: entry.link,
    messageId: entry.id,
  }));
};

/**
 * What to show for a message with a one-time code: titled and placed as a
 * new-mail notice, with `line`, which names the code, as its only text.
 */
export const codeNoticeFor = (
  entry: FeedEntry,
  line: string,
  options: NoticeOptions
): Notice => withProfile(titleOf(entry, options), [line], options);

/** The link when it is on Gmail's origin with no credentials, else Gmail's inbox. */
export const messageUrl = (link: string | undefined, inbox: string) => {
  if (link === undefined) {
    return inbox;
  }

  const url = URL.parse(link);

  return url &&
    url.origin === URL.parse(inbox)?.origin &&
    url.username === "" &&
    url.password === ""
    ? url.href
    : inbox;
};

/**
 * Text as libnotify's servers show it: they read a body as markup, and
 * Electron passes it on unescaped, so a tag in mail would format it or drop.
 */
export const escapeNotificationMarkup = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
