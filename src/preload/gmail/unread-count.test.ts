import { delay } from "es-toolkit";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pageHooks } from "#core/gmail-hooks.ts";

import { keepHooks } from "./hooks.ts";
import { watchUnreadCount } from "./unread-count.ts";

/** Inbox's row as the live page draws it, with `count` beside it. */
const row = (count: string) =>
  `<div class="aio"><span class="nU"><a href="https://mail.google.com/mail/u/0/#inbox">Inbox</a></span>${count === "" ? "" : `<div class="bsU">${count}</div>`}</div>`;

/** A page with Gmail's navigation, watched, and what it sent. */
const watched = (count: string) => {
  const { document, window } = parseHTML(
    `<html><body><div role="navigation"><div class="wT">${row(count)}</div></div></body></html>`
  );
  const sent: string[] = [];

  vi.stubGlobal("MutationObserver", window.MutationObserver);

  const watcher = watchUnreadCount(document, (text) => sent.push(text));

  return { document, sent, check: watcher.check };
};

/** Lets the observer's callback run. */
const settle = () => delay(0);

describe(watchUnreadCount, () => {
  beforeEach(() => {
    keepHooks(pageHooks());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    keepHooks([]);
  });

  it("sends the count at a check, and again only once it changed", () => {
    const page = watched("1 : 2");

    page.check();
    page.check();

    expect(page.sent).toStrictEqual(["1 : 2"]);
  });

  it("hears a row Gmail drew anew, and then a change of its count, with no check between", async () => {
    const page = watched("1 : 2");

    page.check();
    page.document.querySelector(".aio")?.remove();
    page.document
      .querySelector(".wT")
      ?.insertAdjacentHTML("beforeend", row("3 : 4"));
    await settle();

    const count = page.document.querySelector(".bsU");

    if (count) {
      count.textContent = "5 : 6";
    }

    await settle();

    expect(page.sent).toStrictEqual(["1 : 2", "3 : 4", "5 : 6"]);
  });

  it("sends an empty text once the count goes, as at 0, and nothing for a change that leaves it", async () => {
    const page = watched("1 : 2");

    page.check();
    page.document
      .querySelector('[role="navigation"]')
      ?.insertAdjacentHTML("beforeend", "<div>Labels</div>");
    await settle();
    page.document.querySelector(".bsU")?.remove();
    await settle();

    expect(page.sent).toStrictEqual(["1 : 2", ""]);
  });

  it("sends nothing before the document's setup gave it the hook", () => {
    const page = watched("1 : 2");

    keepHooks([]);
    page.check();

    expect(page.sent).toStrictEqual([]);
  });
});
