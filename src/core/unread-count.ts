import type { MailStatus } from "./feed.ts";
import type { GmailUnreadBadge, UnreadCountSection } from "./settings.ts";

/**
 * The row of Inbox in Gmail's navigation, where its count changes; the
 * `unreadCount` hook's anchor is its count.
 */
export const INBOX_ROW = 'div:has(> span > a[href*="#inbox"])';

/** Gmail's two counts beside Inbox, as Important first draws them. */
export interface NavSplit {
  first: number;
  inbox: number;
}

/** What Gmail's count beside Inbox reads: two numbers, or one. */
export type NavCount = NavSplit | { inbox: number };

const digitsOf = (part: string) => Number(part.replaceAll(/\D/gu, ""));

/**
 * Gmail's count beside Inbox, "1 : 2" or "11", each part read by its digits
 * alone, so grouping in any language's numbers does not matter; nothing for
 * text with no digit, more than two parts, or a number past the safe range.
 */
export const parseNavCount = (text: string): NavCount | undefined => {
  if (!/\d/u.test(text)) {
    return;
  }

  const counts = text.split(":").map(digitsOf);

  if (counts.length > 2 || !counts.every(Number.isSafeInteger)) {
    return;
  }

  const [first = 0, inbox = 0] = counts;

  return counts.length === 2 ? { first, inbox } : { inbox: first };
};

/** Whether the count read is Gmail's two, which the page alone shows. */
export const isNavSplit = (count: NavCount | undefined): count is NavSplit =>
  count !== undefined && "first" in count;

/**
 * The profile's count as shown: the feed's, unless the first section's is
 * chosen and the page last read two counts. Signed out or not yet polled,
 * none, whatever the page read; none either while unread badges are off, so
 * every count Meru shows outside the page goes with them.
 */
export const shownUnread = ({
  badges,
  section,
  feed,
  split,
}: {
  badges: boolean;
  section: UnreadCountSection;
  feed: { status: MailStatus; unreadCount: number | null };
  split: NavSplit | undefined;
}): number | null => {
  if (!badges || feed.unreadCount === null) {
    return null;
  }

  return section === "firstSection" && split ? split.first : feed.unreadCount;
};

/**
 * Whether the tab is in the main window's page area: the selected tab while
 * it shows alone, else any pane of the split on screen.
 */
export const inPageArea = (
  tabId: string,
  {
    selectedTabId,
    panes,
  }: { selectedTabId: string; panes: readonly { tabId: string }[] | null }
) =>
  panes ? panes.some((pane) => pane.tabId === tabId) : selectedTabId === tabId;

/**
 * The count Gmail's tile shows: the profile's as shown, which unread badges
 * off has already taken, unless the choice hides it, always or while Gmail is
 * in the page area, whose inbox shows it there.
 */
export const gmailTileUnread = ({
  choice,
  count,
  gmailInPageArea,
}: {
  choice: GmailUnreadBadge;
  count: number | null;
  gmailInPageArea: boolean;
}) =>
  choice === "never" || (choice === "whenInactive" && gmailInPageArea)
    ? null
    : count;
