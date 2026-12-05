import { INBOX_ROW } from "#core/unread-count.ts";

import { hookMatches } from "./health.ts";
import { pageHook } from "./hooks.ts";

/**
 * Reports the text of Gmail's count beside Inbox when it differs from the
 * last reported: at each `check`, and between checks on each change under
 * Inbox's row, the only place it changes, which each check finds again in
 * case Gmail drew the row anew.
 */
export const watchUnreadCount = (
  root: ParentNode,
  send: (text: string) => void
) => {
  let sent: string | undefined;
  let row: Element | null = null;
  let observer: MutationObserver | undefined;

  const report = () => {
    const hook = pageHook("unreadCount");

    if (!hook) {
      return;
    }

    const text = hookMatches(hook, root)[0]?.textContent ?? "";

    if (text !== sent) {
      sent = text;
      send(text);
    }
  };

  return {
    check: () => {
      report();

      const next = root.querySelector(INBOX_ROW);

      if (next === row) {
        return;
      }

      observer?.disconnect();
      row = next;

      if (row) {
        observer ??= new MutationObserver(report);
        observer.observe(row, {
          childList: true,
          characterData: true,
          subtree: true,
        });
      }
    },
  };
};
