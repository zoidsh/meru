import type { FeedEntry, Sender } from "./feed.ts";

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
}

/** Names one profile's message among every profile's. */
export const inboxKey = (profileId: string, messageId: string) =>
  `${profileId}/${messageId}`;

/**
 * Every profile's listed mail in one list, newest first by `issued`; a tie
 * keeps the profiles' order and then the feed's. A hidden message is left
 * out, and the list ends at `INBOX_ROW_CAP`.
 */
export const inboxRows = (
  profiles: readonly { id: string; entries: readonly FeedEntry[] }[],
  hidden: ReadonlySet<string>
): InboxRow[] =>
  profiles
    .flatMap(({ id, entries }) =>
      entries
        .filter((entry) => !hidden.has(inboxKey(id, entry.id)))
        .map((entry) => ({
          profileId: id,
          messageId: entry.id,
          senderName: entry.senderName,
          senderAddress: entry.senderAddress,
          contributors: [...entry.contributors],
          subject: entry.subject,
          summary: entry.summary,
          issued: entry.issued,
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

/**
 * An action the inbox started on a message: running, or done at `at` and
 * waiting for a poll that started after it to say what the feed now lists.
 */
export type PendingAction =
  | { phase: "running"; profileId: string }
  | { phase: "done"; profileId: string; at: number };

/**
 * What stays hidden once a poll of `profileId` that started at `startedAt`
 * has listed `listed`: a running action stays, a done one stays only while
 * the poll started no later than the millisecond it ended, which cannot say
 * whether the feed was read after it, and the feed still lists its message.
 * Another profile's are left as they were.
 */
export const afterPoll = (
  pending: ReadonlyMap<string, PendingAction>,
  profileId: string,
  startedAt: number,
  listed: ReadonlySet<string>
): Map<string, PendingAction> =>
  new Map(
    [...pending].filter(([key, action]) => {
      if (action.profileId !== profileId || action.phase === "running") {
        return true;
      }

      return (
        startedAt <= action.at && listed.has(key.slice(profileId.length + 1))
      );
    })
  );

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
