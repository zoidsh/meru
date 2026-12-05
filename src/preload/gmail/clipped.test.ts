import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CLIPPED_FRAME_NAME,
  CLIPPED_FRAME_SANDBOX,
  CLIPPED_FRAME_TIMEOUT_MS,
} from "#core/clipped-messages.ts";
import { pageHooks } from "#core/gmail-hooks.ts";

import { clippedLoader } from "./clipped.ts";
import { keepHooks } from "./hooks.ts";

const ORIGIN = "https://mail.google.com";

// The DOM's own `Event`, which linkedom's elements dispatch; Node's they refuse.
const { Event: DomEvent } = parseHTML("").window;

const notice = (id: string) =>
  `<div class="iX">[Message clipped] <a href="${ORIGIN}/mail/u/0/?ui=2&amp;ik=1&amp;view=lg&amp;permmsgid=${id}" target="_blank">View entire message</a></div>`;

/**
 * Gmail's page on its origin, as the preload sees it, showing a thread of
 * one clipped message per id, each linking to the print view `linkTo` names.
 */
const thread = (ids: readonly string[], linkTo = (id: string) => id) => {
  const { document } = parseHTML(
    `<html><body><div role="list">${ids
      .map(
        (id) =>
          `<div role="listitem"><div data-message-id="#${id}"><div class="ii gt"><div class="a3s"><div><p>Start of ${id}</p>${notice(linkTo(id))}</div></div></div></div></div>`
      )
      .join("")}</div></body></html>`
  );

  vi.stubGlobal("document", document);
  vi.stubGlobal("location", { origin: ORIGIN });

  return document;
};

const frames = (document: Document) =>
  [...document.querySelectorAll("iframe")].map((frame) => ({
    name: frame.getAttribute("name"),
    sandbox: frame.getAttribute("sandbox"),
    message: frame.closest<HTMLElement>("[data-message-id]")?.dataset.messageId,
    src: frame.getAttribute("src"),
  }));

/** Webframe's lookup, which finds no frame until the page has drawn one. */
const styler = { findFrameByName: () => null };

/** No frame here loads, so none has a link to click. */
const noLinks = () => {
  throw new Error("No link can be clicked here");
};

describe(clippedLoader, () => {
  beforeEach(() => {
    vi.useFakeTimers();
    keepHooks(pageHooks());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("frames each clipped body once, sandboxed, on the print view of its own message", () => {
    const document = thread(["msg-a:r1", "msg-a:r2"]);
    const load = clippedLoader(styler, noLinks);

    load(true);
    load(true);

    expect(frames(document)).toStrictEqual(
      ["msg-a:r1", "msg-a:r2"].map((id, index) => ({
        name: `${CLIPPED_FRAME_NAME}${index + 1}`,
        sandbox: CLIPPED_FRAME_SANDBOX,
        message: `#${id}`,
        src: `${ORIGIN}/mail/u/0/?ui=2&ik=1&view=lg&permmsgid=${id}`,
      }))
    );
  });

  it("frames nothing with no hook for it in the table", () => {
    const document = thread(["msg-a:r1"]);

    keepHooks([]);
    clippedLoader(styler, noLinks)(true);

    expect(frames(document)).toStrictEqual([]);
  });

  it("frames no body whose link names another message", () => {
    const document = thread(["msg-a:r1"], () => "msg-a:r9");

    clippedLoader(styler, noLinks)(true);

    expect(frames(document)).toStrictEqual([]);
  });

  it("takes away a frame that has not loaded in time, and never frames its body again", () => {
    const document = thread(["msg-a:r1"]);
    const load = clippedLoader(styler, noLinks);

    load(true);
    vi.advanceTimersByTime(CLIPPED_FRAME_TIMEOUT_MS - 1);
    expect(frames(document)).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(frames(document)).toStrictEqual([]);

    load(true);
    expect(frames(document)).toStrictEqual([]);
  });

  it("takes away a frame whose load shows no print view it can read, and never frames its body again", () => {
    const document = thread(["msg-a:r1", "msg-a:r2"]);
    const load = clippedLoader(styler, noLinks);

    load(true);
    // No document to read, as for an error page off Gmail's origin.
    document.querySelector("iframe")?.dispatchEvent(new DomEvent("load"));
    load(true);

    expect(frames(document).map(({ message }) => message)).toStrictEqual([
      "#msg-a:r2",
    ]);
  });

  it("off, takes every frame away, and on again frames each body anew", () => {
    const document = thread(["msg-a:r1"]);
    const load = clippedLoader(styler, noLinks);

    load(true);
    load(false);
    expect(frames(document)).toStrictEqual([]);

    // A frame the switch took away did not fail.
    vi.advanceTimersByTime(CLIPPED_FRAME_TIMEOUT_MS);
    load(true);
    expect(frames(document).map(({ name }) => name)).toStrictEqual([
      `${CLIPPED_FRAME_NAME}2`,
    ]);
  });
});
