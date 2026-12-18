import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { pageHooks } from "#core/gmail-hooks.ts";

import { keepHooks } from "./hooks.ts";
import { watchOutOfOffice } from "./out-of-office.ts";

/** Gmail's `:7`, as it is with the reply off, which an id `:k` fills while it is on. */
const EMPTY = '<div id=":7" style="display:none;"></div>';
const BANNER = '<div id=":7"><div id=":k">Out of office</div></div>';

const watched = (top: string) => {
  const { document } = parseHTML(
    `<html><body>${top}<div role="main"></div></body></html>`
  );
  const sent: boolean[] = [];
  const watcher = watchOutOfOffice(document, (on) => sent.push(on));

  return { document, sent, check: watcher.check };
};

describe(watchOutOfOffice, () => {
  beforeEach(() => {
    keepHooks(pageHooks());
  });

  afterEach(() => {
    keepHooks([]);
  });

  it("tells the banner shown at the first check, and again only once it goes", () => {
    const page = watched(BANNER);

    page.check();
    page.check();
    page.document.querySelector(String.raw`#\:k`)?.remove();
    page.check();

    expect(page.sent).toStrictEqual([true, false]);
  });

  it("tells no banner for Gmail's empty element of the same id, and tells one that appears there", () => {
    const page = watched(EMPTY);

    page.check();
    page.document
      .querySelector(String.raw`#\:7`)
      ?.insertAdjacentHTML("beforeend", '<div id=":k">Out of office</div>');
    page.check();

    expect(page.sent).toStrictEqual([false, true]);
  });

  it("never takes a banner's shape inside mail", () => {
    const page = watched(`<div data-message-id="m">${BANNER}</div>`);

    page.check();

    expect(page.sent).toStrictEqual([false]);
  });

  it("tells nothing before the document's setup brings its hooks", () => {
    keepHooks([]);

    const page = watched(BANNER);

    page.check();

    expect(page.sent).toStrictEqual([]);
  });
});
