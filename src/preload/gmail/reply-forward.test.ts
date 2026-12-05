import { noop } from "es-toolkit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pageHooks } from "#core/gmail-hooks.ts";

import { keepHooks } from "./hooks.ts";
import { dockReplies } from "./reply-forward.ts";

/** What the click sent again carries of its init. */
class FakeMouseEvent {
  shiftKey: boolean;

  constructor(_type: string, init: { shiftKey?: boolean }) {
    this.shiftKey = init.shiftKey ?? false;
  }
}

/** A document that keeps its click listeners, so a test can call them. */
const fakeDocument = () => {
  const listeners = new Set<(event: unknown) => void>();

  vi.stubGlobal("document", {
    addEventListener: (_type: string, listener: (event: unknown) => void) => {
      listeners.add(listener);
    },
    removeEventListener: (
      _type: string,
      listener: (event: unknown) => void
    ) => {
      listeners.delete(listener);
    },
  });

  return listeners;
};

describe(dockReplies, () => {
  beforeEach(() => {
    // Any object passes the listener's `instanceof Element`.
    vi.stubGlobal("Element", Object);
    vi.stubGlobal("window", {});
    vi.stubGlobal("MouseEvent", FakeMouseEvent);
  });

  afterEach(() => {
    dockReplies(false);
    vi.unstubAllGlobals();
  });

  it("adds no listener with no hook for the row in the table", () => {
    const listeners = fakeDocument();

    keepHooks([]);
    dockReplies(true);

    expect(listeners.size).toBe(0);
  });

  it("sends a plain click on the row's link again with Shift, the link found by the table's selectors", () => {
    const listeners = fakeDocument();
    const asked: string[] = [];
    const sent: boolean[] = [];
    const link = {
      dispatchEvent: (again: FakeMouseEvent) => sent.push(again.shiftKey),
    };
    const event = {
      target: {
        closest: (selector: string) => {
          asked.push(selector);

          return link;
        },
      },
      isTrusted: true,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      stopImmediatePropagation: noop,
    };
    const replyRow = pageHooks().find((hook) => hook.name === "replyRow");

    keepHooks(pageHooks());
    dockReplies(true);
    dockReplies(true);

    expect(listeners.size).toBe(1);

    for (const listener of listeners) {
      listener(event);
    }

    expect(asked).toStrictEqual([replyRow?.selectors.join(", ")]);
    expect(sent).toStrictEqual([true]);

    dockReplies(false);

    expect(listeners.size).toBe(0);
  });
});
