import type { FeedEntry, Sender } from "./feed.ts";
import type { MailAction } from "./mail-actions.ts";

/**
 * At most this many rows reach the shell, so ten profiles' 20 apiece and
 * more fit while nothing a feed says can grow the slice without bound.
 */
export const INBOX_ROW_CAP = 500;

/** One unread message in the unified inbox, as the shell is sent it. */
export interface InboxRow {
  profileId: string;
  messageId: string;
  senderName: string;
  senderAddress: string;
  /** The thread's other senders, as `FeedEntry` has them. */
  contributors: Sender[];
  subject: string;
  summary: string;
  issued: number;
  /** The action the row waits on Gmail for, if any. */
  waiting: MailAction | null;
}

/** Names one profile's message among every profile's. */
export const inboxKey = (profileId: string, messageId: string) =>
  `${profileId}/${messageId}`;

/**
 * Every profile's listed mail in one list, newest first by `issued`; a tie
 * keeps the profiles' order and then the feed's. A message with a wait is
 * marked with its action, and the list ends at `INBOX_ROW_CAP`.
 */
export const inboxRows = (
  profiles: readonly { id: string; entries: readonly FeedEntry[] }[],
  waits: ReadonlyMap<string, Pick<Wait, "action">>
): InboxRow[] =>
  profiles
    .flatMap(({ id, entries }) =>
      entries.map((entry) => ({
        profileId: id,
        messageId: entry.id,
        senderName: entry.senderName,
        senderAddress: entry.senderAddress,
        contributors: [...entry.contributors],
        subject: entry.subject,
        summary: entry.summary,
        issued: entry.issued,
        waiting: waits.get(inboxKey(id, entry.id))?.action ?? null,
      }))
    )
    .toSorted((a, b) => b.issued - a.issued)
    .slice(0, INBOX_ROW_CAP);

type Senders = Pick<InboxRow, "senderName" | "senderAddress" | "contributors">;

/** At most this many senders of a row show an icon. */
const ICONS_SHOWN = 3;

/** The senders of a row whose icons show: the author's first. */
export const iconSenders = (row: Senders): Sender[] => [
  { name: row.senderName, address: row.senderAddress },
  ...row.contributors.slice(0, ICONS_SHOWN - 1),
];

const firstName = ({ name, address }: Sender) => {
  const [first = ""] = name.trim().split(/\s/u);
  const at = address.indexOf("@");

  return first || (at === -1 ? address : address.slice(0, at));
};

const fullName = ({ name, address }: Sender) =>
  name ? `${name} <${address}>` : address;

/**
 * What a row's sender cell says: its line, the author's name or address
 * alone, or with contributors each sender's first name, and its tooltip,
 * every sender as mail clients write one. `joiner` goes between senders.
 */
export const sendersText = (row: Senders, joiner: string) => {
  const author = { name: row.senderName, address: row.senderAddress };
  const senders = [author, ...row.contributors];

  return {
    line:
      row.contributors.length === 0
        ? author.name || author.address
        : senders.map(firstName).join(joiner),
    title: senders.map(fullName).join(joiner),
  };
};

/** How long after its request ended a wait gives up for want of an answer. */
export const WAIT_LIMIT = 30_000;

/**
 * An action the inbox started on a message, whose row waits in view while
 * its request runs, then until a poll of its profile that counts says
 * whether the feed still lists the message. `reads` counts the counting
 * reads that listed it; `recheckAt` is when the recheck's poll was asked
 * for, from which a read decides, and none until it is.
 */
export type Wait =
  | { action: MailAction; profileId: string; phase: "running" }
  | {
      action: MailAction;
      profileId: string;
      phase: "checking";
      endedAt: number;
      reads: 0 | 1;
      recheckAt?: number;
    };

/**
 * How a wait ended: its message no longer listed, still listed at the
 * recheck or at `WAIT_LIMIT` after one read listed it, its profile signed
 * out, or no read within `WAIT_LIMIT`.
 */
export type WaitEnd = "gone" | "refused" | "signedOut" | "unconfirmed";

/** What a poll read: the ids of the messages the feed listed, or why none. */
export type FeedRead = ReadonlySet<string> | "failed" | "signedOut";

export interface Waits {
  waits: Map<string, Wait>;
  ended: { key: string; wait: Wait; end: WaitEnd }[];
}

/**
 * The waits left once a poll of `profileId` that started at `startedAt` read
 * `listed`, and those it ended. The first counting read without the message
 * ends its wait as gone; one with it moves to `reads: 1`, which wants a
 * recheck, and a read from `recheckAt` says gone or refused. A failed poll
 * decides nothing, a signed-out one ends every wait of its profile, and
 * another profile's waits are left as they were.
 */
export const afterRead = (
  waits: ReadonlyMap<string, Wait>,
  profileId: string,
  startedAt: number,
  listed: FeedRead
): Waits => {
  const left = new Map<string, Wait>();
  const ended: Waits["ended"] = [];

  for (const [key, wait] of waits) {
    if (wait.profileId !== profileId || listed === "failed") {
      left.set(key, wait);
    } else if (listed === "signedOut") {
      ended.push({ key, wait, end: "signedOut" });
    } else if (
      wait.phase === "running" ||
      // A poll started in the millisecond the request ended counts: Date.now
      // and the timer that starts the poll the action asked for tick apart,
      // so that poll often lands in the same millisecond. One that was in
      // flight and read the feed before the action either lists the
      // message, which only asks for the recheck, or does not, when it was
      // gone anyway.
      startedAt < wait.endedAt
    ) {
      left.set(key, wait);
    } else if (!listed.has(key.slice(profileId.length + 1))) {
      ended.push({ key, wait, end: "gone" });
    } else if (wait.reads === 0) {
      left.set(key, { ...wait, reads: 1 });
    } else if (wait.recheckAt === undefined || startedAt < wait.recheckAt) {
      left.set(key, wait);
    } else {
      ended.push({ key, wait, end: "refused" });
    }
  }

  return { waits: left, ended };
};

const awaitsRecheck = (wait: Wait | undefined) =>
  wait?.phase === "checking" &&
  wait.reads === 1 &&
  wait.recheckAt === undefined;

/** The keys of the waits a read moved to wanting a recheck. */
export const newRechecks = (
  before: ReadonlyMap<string, Wait>,
  after: ReadonlyMap<string, Wait>
) =>
  [...after]
    .filter(
      ([key, wait]) => awaitsRecheck(wait) && !awaitsRecheck(before.get(key))
    )
    .map(([key]) => key);

/**
 * The waits once the recheck poll of `keys` is asked for at `at`, which each
 * that still wants one takes as its `recheckAt`. Stamped as the poll is
 * asked for rather than ahead of it, since a timer can fire a millisecond
 * or more before `Date.now` says its delay has passed.
 */
export const recheckAsked = (
  waits: ReadonlyMap<string, Wait>,
  keys: readonly string[],
  at: number
): Map<string, Wait> =>
  new Map(
    [...waits].map(([key, wait]) => [
      key,
      keys.includes(key) && awaitsRecheck(wait)
        ? { ...wait, recheckAt: at }
        : wait,
    ])
  );

/**
 * The waits left at `now`, and those that have had no answer within
 * `WAIT_LIMIT`: refused if a read still listed the message, as its recheck
 * would most likely have said, else unconfirmed.
 */
export const expired = (
  waits: ReadonlyMap<string, Wait>,
  now: number
): Waits => {
  const left = new Map<string, Wait>();
  const ended: Waits["ended"] = [];

  for (const [key, wait] of waits) {
    if (wait.phase === "checking" && now - wait.endedAt >= WAIT_LIMIT) {
      ended.push({
        key,
        wait,
        end: wait.reads === 1 ? "refused" : "unconfirmed",
      });
    } else {
      left.set(key, wait);
    }
  }

  return { waits: left, ended };
};

/** How a row's date is written: the time today, the day this year, else the date. */
export type DateForm = "time" | "day" | "date";

export const dateForm = (issued: number, now: Date): DateForm => {
  const date = new Date(issued);

  if (date.getFullYear() !== now.getFullYear()) {
    return "date";
  }

  return date.getMonth() === now.getMonth() && date.getDate() === now.getDate()
    ? "time"
    : "day";
};
