import { INBOX_ROW } from "#core/unread-count.ts";

import { hookMatches } from "./health.ts";
import { pageHook } from "./hooks.ts";

/**
 * Where Inbox's row sits: Gmail's navigation, which outlives a redraw of the
 * row, or else the row's parent.
 */
const containerOf = (row: Element) =>
  row.closest('[role="navigation"]') ?? row.parentElement;

/**
 * Reports the text of Gmail's count beside Inbox when it differs from the
 * last reported: at each `check`, and between checks on each change in the
 * navigation that holds Inbox's row, so a row Gmail draws anew is still
 * heard; each check finds the navigation again.
 */
export const watchUnreadCount = (
  root: ParentNode,
  send: (text: string) => void
) => {
  let sent: string | undefined;
  let watched: Element | null = null;
  let observer: MutationObserver | undefined;

  const report = (within: ParentNode) => {
    const hook = pageHook("unreadCount");

    if (!hook) {
      return;
    }

    const text = hookMatches(hook, within)[0]?.textContent ?? "";

    if (text !== sent) {
      sent = text;
      send(text);
    }
  };

  return {
    check: () => {
      report(root);

      const row = root.querySelector(INBOX_ROW);
      const next = row && containerOf(row);

      if (next === watched) {
        return;
      }

      observer?.disconnect();
      watched = next;

      if (watched) {
        const container = watched;

        observer = new MutationObserver(() => {
          report(container);
        });
        observer.observe(container, {
          childList: true,
          characterData: true,
          subtree: true,
        });
      }
    },
  };
};
