import { GMAIL_ACTION_CODE_MAP, GMAIL_URL, isGmailInboxListHash } from "@meru/shared/gmail";
import { ms } from "@meru/shared/ms";
import { $, $$ } from "select-dom";
import { inboxAnchorElementSelector, refreshButtonElementSelector } from "./lib/selectors";

declare global {
  interface Window {
    GM_ID_KEY: string;
  }
}

let gmailIdKey: string | undefined;

async function fetchGmail(path = "", fetchOptions?: Parameters<typeof fetch>[1]) {
  return fetch(`${GMAIL_URL}${path}`, fetchOptions);
}

export async function sendMailAction(mailId: string, action: keyof typeof GMAIL_ACTION_CODE_MAP) {
  if (!gmailIdKey) {
    const gmailDocument = await fetchGmail().then((res) => res.text());

    gmailIdKey = /var GM_ID_KEY = '([a-z0-9]+)';/.exec(gmailDocument)?.[1];

    if (!gmailIdKey) {
      throw new Error("Gmail ID key is missing");
    }
  }

  const gmailActionToken = document.cookie
    .split("; ")
    .find((row) => row.startsWith("GMAIL_AT="))
    ?.split("=")[1];

  if (!gmailActionToken) {
    throw new Error("Action token is missing");
  }

  const command = "l:all";
  const labels: [] = [];
  const ids: [] = [];
  const actionCode = GMAIL_ACTION_CODE_MAP[action];

  const body = new FormData();

  body.append(
    "s_jr",
    JSON.stringify([
      null,
      [
        [null, null, null, [null, actionCode, mailId, mailId, command, [], labels, ids]],
        [null, null, null, null, null, null, [null, true, false]],
        [null, null, null, null, null, null, [null, true, false]],
      ],
      2,
      null,
      null,
      null,
      gmailIdKey,
    ]),
  );

  const res = await fetchGmail(
    `/s/?v=or&ik=${gmailIdKey}&at=${gmailActionToken}&subui=chrome&hl=en&ts=${Date.now()}`,
    {
      method: "POST",
      credentials: "include",
      body,
    },
  );

  await res.text();
}

/*
 * Gmail keeps every list it has drawn, each with a Refresh control of its own,
 * and hides all but the current one. Pressing a hidden one leaves "Loading..."
 * stuck over the list at the next navigation, so only a rendered control is
 * ever pressed.
 */
function findVisibleRefreshButton() {
  return $$(refreshButtonElementSelector).find((element) => {
    const { width, height } = element.getBoundingClientRect();

    return width > 0 && height > 0 && element.checkVisibility();
  });
}

/*
 * Gmail's Refresh control is bound to the raw pointer and mouse sequence, so
 * `HTMLElement.click()` on it does nothing.
 */
function pressRefreshButton(refreshButtonElement: HTMLElement) {
  const { left, top, width, height } = refreshButtonElement.getBoundingClientRect();

  const eventInit = {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: left + width / 2,
    clientY: top + height / 2,
  };

  const previouslyFocusedElement = document.activeElement;

  refreshButtonElement.dispatchEvent(new PointerEvent("pointerdown", eventInit));
  refreshButtonElement.dispatchEvent(new MouseEvent("mousedown", eventInit));
  refreshButtonElement.dispatchEvent(new PointerEvent("pointerup", eventInit));
  refreshButtonElement.dispatchEvent(new MouseEvent("mouseup", eventInit));
  refreshButtonElement.dispatchEvent(new MouseEvent("click", eventInit));

  // Gmail clears the pressed and focused look only on leave and blur, which
  // no real pointer is there to send after a synthetic click.
  refreshButtonElement.dispatchEvent(
    new PointerEvent("pointerout", { ...eventInit, relatedTarget: null }),
  );
  refreshButtonElement.dispatchEvent(
    new PointerEvent("pointerleave", { ...eventInit, relatedTarget: null }),
  );
  refreshButtonElement.dispatchEvent(
    new MouseEvent("mouseout", { ...eventInit, relatedTarget: null }),
  );
  refreshButtonElement.dispatchEvent(
    new MouseEvent("mouseleave", { ...eventInit, relatedTarget: null }),
  );

  // Gmail focuses the control on mousedown, which would take the caret out of
  // a compose editor on every programmatic refresh; Chromium keeps the
  // selection when the editor is refocused.
  if (document.activeElement === refreshButtonElement) {
    if (
      previouslyFocusedElement instanceof HTMLElement &&
      previouslyFocusedElement !== document.body
    ) {
      previouslyFocusedElement.focus();
    } else {
      refreshButtonElement.blur();
    }
  }
}

/*
 * Long enough for Gmail to draw an inbox it has not drawn yet, or for the
 * toolbar to come back once the rows the user selected are cleared.
 */
const OWED_REFRESH_WAIT = ms("10s");

const OWED_REFRESH_POLL_INTERVAL = ms("100ms");

let isInboxRefreshOwed = false;

let owedRefreshPoll: ReturnType<typeof setInterval> | undefined;

function stopWaitingForInboxRefreshButton() {
  clearInterval(owedRefreshPoll);

  owedRefreshPoll = undefined;
}

function settleOwedInboxRefresh() {
  isInboxRefreshOwed = false;

  stopWaitingForInboxRefreshButton();

  window.removeEventListener("hashchange", payOwedInboxRefresh);
}

function payOwedInboxRefresh() {
  if (!isInboxRefreshOwed || owedRefreshPoll || !isGmailInboxListHash(window.location.hash)) {
    return;
  }

  const waitStartedAt = Date.now();

  owedRefreshPoll = setInterval(() => {
    if (!isGmailInboxListHash(window.location.hash)) {
      stopWaitingForInboxRefreshButton();

      return;
    }

    const refreshButtonElement = findVisibleRefreshButton();

    if (refreshButtonElement) {
      settleOwedInboxRefresh();

      pressRefreshButton(refreshButtonElement);

      return;
    }

    if (Date.now() - waitStartedAt < OWED_REFRESH_WAIT) {
      return;
    }

    stopWaitingForInboxRefreshButton();

    // No Refresh control anywhere means Gmail no longer marks it as this
    // expects, and the Inbox link is the one other press that syncs. Taken
    // only on the inbox's first page, since anywhere else it navigates away.
    const inboxAnchorElement = $(inboxAnchorElementSelector);

    if (
      !$(refreshButtonElementSelector) &&
      inboxAnchorElement &&
      /^#?(inbox)?(\?|$)/.test(window.location.hash)
    ) {
      settleOwedInboxRefresh();

      inboxAnchorElement.click();
    }
  }, OWED_REFRESH_POLL_INTERVAL);
}

/*
 * A press anywhere but the inbox list leaves the inbox's rows stale: a label's
 * own control fetches only that label, and returning to the inbox fetches
 * nothing. So the inbox is pressed once the user is back on it, however many
 * refreshes were asked for in between.
 */
function oweInboxRefresh() {
  if (!isInboxRefreshOwed) {
    isInboxRefreshOwed = true;

    window.addEventListener("hashchange", payOwedInboxRefresh);
  }

  payOwedInboxRefresh();
}

export function refreshInbox() {
  const refreshButtonElement = findVisibleRefreshButton();

  if (refreshButtonElement) {
    pressRefreshButton(refreshButtonElement);
  }

  if (refreshButtonElement && isGmailInboxListHash(window.location.hash)) {
    settleOwedInboxRefresh();

    return;
  }

  oweInboxRefresh();
}
