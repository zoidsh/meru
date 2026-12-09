import type { IncomingMessage, ServerResponse } from "node:http";

import type { Page } from "@playwright/test";

import { ELSEWHERE_URL, FULL_MESSAGE_PATH, page } from "./pages.ts";
import type { Origins } from "./server.ts";

/** Names of a clipped message's parts, as a person reads them. */
export const CLIPPED_PARTS = {
  clippedText: "The start of a long email",
  fullText: "The whole of a long email",
  notice: "View entire message",
  link: "A link in the long email",
  header: "Account header of the print view",
  collapsed: "A collapsed long email",
} as const;

/**
 * The message whose print view the stand-in serves, one whose it fails, one
 * whose it redirects to the served one's, and one it serves as well, which a
 * thread can show collapsed.
 */
export const CLIPPED_MESSAGES = {
  served: "msg-a:r9",
  failing: "msg-a:r8",
  redirecting: "msg-a:r7",
  collapsed: "msg-a:r6",
};

/** How long the stand-in takes to draw a collapsed message's body once its row is clicked. */
const EXPAND_MS = 300;

const printLink = (id: string) =>
  `${FULL_MESSAGE_PATH}?ui=2&ik=1&view=lg&permmsgid=${id}`;

/**
 * The links a sender put in the long email, by their names, each of which
 * Meru would answer with something of its own were it asked as a window: a
 * site elsewhere, a tab of Drive, a profile, a Gmail window for compose, and
 * a frame of the print view of another message, and an address to write to.
 */
export const clippedLinks = (
  origins: Pick<Origins, "gmail" | "drive" | "signIn">
) => ({
  [CLIPPED_PARTS.link]: ELSEWHERE_URL,
  "A file in Drive": origins.drive,
  "Add another account": `${origins.signIn}AddSession?continue=x`,
  "Write in Gmail": `${origins.gmail}mail/u/0/?view=cm&fs=1&tf=1`,
  "Another long email": `${origins.gmail}${printLink(CLIPPED_MESSAGES.served).slice(1)}`,
  "Write to the sender": "mailto:someone@example.com",
});

/**
 * Gmail's print view of one message, cut to its structure: the account's
 * header, the subject, the sender's and recipients' rows, then the body,
 * whose links open in a new window as Gmail's do. It runs no script.
 */
const printView = (origins: Origins) =>
  page(
    "Print view",
    `<style>html, body { background: #ffffff; }</style>
    <div class="bodycontainer">
      <table><tbody><tr><td>${CLIPPED_PARTS.header}</td></tr></tbody></table>
      <hr>
      <div class="maincontent">
        <table><tbody><tr><td>Subject of the long email</td></tr></tbody></table>
        <hr>
        <table class="message"><tbody>
          <tr><td>From a sender</td><td>Date</td></tr>
          <tr><td colspan="2">To a recipient</td></tr>
          <tr><td colspan="2"><div><p>${CLIPPED_PARTS.fullText}</p>${Object.entries(
            clippedLinks(origins)
          )
            .map(
              ([name, href]) =>
                `<p><a href="${href.replaceAll("&", "&amp;")}" target="_blank">${name}</a></p>`
            )
            .join("")}</div></td></tr>
        </tbody></table>
      </div>
    </div>`
  );

/**
 * Answers the print view of the served message, the failing one's with a
 * server error and the redirecting one's with a redirect to the served
 * one's; any other message's, `view` or path is left to the stand-in's full
 * message page.
 */
export const answerClippedPage = (
  request: IncomingMessage,
  response: ServerResponse,
  origins: Origins
) => {
  const url = request.url ?? "";

  if (
    url === printLink(CLIPPED_MESSAGES.served) ||
    url === printLink(CLIPPED_MESSAGES.collapsed)
  ) {
    response
      .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      .end(printView(origins));

    return true;
  }

  if (url === printLink(CLIPPED_MESSAGES.redirecting)) {
    response
      .writeHead(302, {
        Location: `${origins.gmail}${printLink(CLIPPED_MESSAGES.served).slice(1)}`,
      })
      .end();

    return true;
  }

  if (url === printLink(CLIPPED_MESSAGES.failing)) {
    response
      .writeHead(500, { "Content-Type": "text/html; charset=utf-8" })
      .end(page("Error", "<p>Server error</p>"));

    return true;
  }

  return false;
};

/**
 * Opens a thread in the stand-in of one message per id, each as Gmail draws
 * a message it clipped: the start of its body, then Gmail's notice and its
 * link to the message's print view. The page takes a `frame-src` as Gmail's
 * does, which keeps its frames on its own origin, so a link in a clipped
 * message's frame that went to the frame itself would be blocked, as live.
 *
 * A `collapsed` id is drawn last as Gmail draws a collapsed message, its
 * row alone; a click on the row draws its clipped body a little later, with
 * no move, as Gmail fetches it.
 */
export const openClippedThread = (
  view: Page,
  ids: readonly string[],
  collapsed?: string
) =>
  view.evaluate(
    ([messages, folded, parts, path, expandMs]) => {
      const body = (id: string) => `<div class="ii gt"><div class="a3s"><div>
            <p>${parts.clippedText} ${id}</p>
            <div class="iX">[Message clipped]&nbsp; <a href="${path}?ui=2&amp;ik=1&amp;view=lg&amp;permmsgid=${id}" target="_blank">${parts.notice}</a></div>
          </div></div></div>`;
      const markup = messages
        .map(
          (id) =>
            `<div role="listitem"><div data-message-id="#${id}">${body(id)}</div></div>`
        )
        .join("");
      const foldedMarkup = folded
        ? `<div role="listitem"><div data-message-id="#${folded}"><div>${parts.collapsed}</div></div></div>`
        : "";

      const policy = document.createElement("meta");

      policy.httpEquiv = "Content-Security-Policy";
      policy.content = "frame-src 'self'";
      document.head.append(policy);
      document.querySelector('[gh="tl"]')?.setAttribute("hidden", "");
      document
        .querySelector('[role="main"]')
        ?.insertAdjacentHTML(
          "beforeend",
          `<h2 data-legacy-thread-id="t1">Thread</h2><div role="list">${markup}${foldedMarkup}</div>`
        );

      if (folded) {
        const row = document.querySelector(
          `[data-message-id="#${folded}"] > div`
        );

        row?.addEventListener(
          "click",
          () => {
            setTimeout(() => {
              row.insertAdjacentHTML("afterend", body(folded));
            }, expandMs);
          },
          { once: true }
        );
      }
      location.hash = "#inbox/t1";
    },
    [ids, collapsed, CLIPPED_PARTS, FULL_MESSAGE_PATH, EXPAND_MS] as const
  );
