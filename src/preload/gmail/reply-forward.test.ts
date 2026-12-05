import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pageHooks } from "#core/gmail-hooks.ts";

import { keepHooks } from "./hooks.ts";
import { dockReplies } from "./reply-forward.ts";

type Keys = Partial<
  Record<"shiftKey" | "ctrlKey" | "metaKey" | "altKey", boolean>
>;

/**
 * A thread's Reply and Forward below it, and a link of the same shape
 * elsewhere, each recording the clicks it hears.
 */
const pageWithRow = () => {
  const { window, document } = parseHTML(
    '<html><body><div class="amn"><span role="link" id="reply">Reply</span><span role="link" id="forward">Forward</span></div><div class="other"><span role="link" id="elsewhere">Other</span></div></body></html>'
  );

  /** linkedom has no `MouseEvent`; the listener reads only its Shift. */
  class SentAgain extends window.Event {
    shiftKey: boolean;

    constructor(type: string, init: EventInit & Keys) {
      super(type, init);
      this.shiftKey = init.shiftKey ?? false;
    }
  }

  vi.stubGlobal("document", document);
  vi.stubGlobal("window", window);
  vi.stubGlobal("Element", window.Element);
  vi.stubGlobal("MouseEvent", SentAgain);

  const heard: { id: string; trusted: boolean; shift: boolean }[] = [];

  for (const link of document.querySelectorAll('[role="link"]')) {
    link.addEventListener("click", (event: Event & Keys) => {
      heard.push({
        id: link.id,
        // linkedom leaves `isTrusted` unset on the events it makes.
        trusted: event.isTrusted === true,
        shift: event.shiftKey === true,
      });
    });
  }

  /** A person's click on the element of `id`, with `keys` held. */
  const click = (id: string, keys: Keys = {}) => {
    const event = new window.Event("click", { bubbles: true });

    Object.defineProperty(event, "isTrusted", { value: true });
    Object.assign(event, {
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      ...keys,
    });
    document.querySelector(`#${id}`)?.dispatchEvent(event);
  };

  /** The clicks the listener sent again, which no person made. */
  const sentAgain = () => heard.filter(({ trusted }) => !trusted);

  return { click, sentAgain };
};

describe(dockReplies, () => {
  beforeEach(() => {
    keepHooks(pageHooks());
  });

  afterEach(() => {
    dockReplies(false);
    vi.unstubAllGlobals();
  });

  it("sends a plain click on the row's Reply or Forward again with Shift, once however often it is turned on", () => {
    const { click, sentAgain } = pageWithRow();

    dockReplies(true);
    dockReplies(true);
    click("reply");
    click("forward");

    expect(sentAgain()).toStrictEqual([
      { id: "reply", trusted: false, shift: true },
      { id: "forward", trusted: false, shift: true },
    ]);
  });

  it("leaves a click outside the row alone", () => {
    const { click, sentAgain } = pageWithRow();

    dockReplies(true);
    click("elsewhere");

    expect(sentAgain()).toStrictEqual([]);
  });

  it.each(["shiftKey", "ctrlKey", "metaKey", "altKey"] as const)(
    "leaves a click with %s held alone",
    (key) => {
      const { click, sentAgain } = pageWithRow();

      dockReplies(true);
      click("reply", { [key]: true });

      expect(sentAgain()).toStrictEqual([]);
    }
  );

  it("leaves every click alone once off, and with no hook for the row in the table", () => {
    const { click, sentAgain } = pageWithRow();

    dockReplies(true);
    dockReplies(false);
    click("reply");
    keepHooks([]);
    dockReplies(true);
    click("reply");

    expect(sentAgain()).toStrictEqual([]);
  });
});
