import { describe, expect, it } from "vitest";

import { isKeyMadeMenu, onEmptySpace } from "./context-menu.ts";
import type { MenuTarget } from "./context-menu.ts";

describe(isKeyMadeMenu, () => {
  it("tells the keyboard's contextmenu, with no button, from a click's", () => {
    expect(isKeyMadeMenu({ button: -1 })).toBeTruthy();
    expect(isKeyMadeMenu({ button: 2 })).toBeFalsy();
    // Control-click on macOS
    expect(isKeyMadeMenu({ button: 0 })).toBeFalsy();
  });
});

/** An element under `parent`, with the attributes and `data-` attributes given. */
const element = (
  tagName: string,
  parent: MenuTarget | null,
  attributes: Record<string, string> = {},
  dataset: Record<string, string> = {}
): MenuTarget => ({
  tagName,
  getAttribute: (name) => attributes[name] ?? null,
  dataset,
  parentElement: parent,
});

/** A right click on `target`. */
const click = (target: MenuTarget, more = {}) => ({
  button: 2,
  defaultPrevented: false,
  target,
  ...more,
});

describe(onEmptySpace, () => {
  const sidebar = element("DIV", null, { role: "tablist" });
  const area = element("DIV", sidebar, {}, { tabArea: "listed" });

  it("opens on the sidebar's padding and the room between its tabs", () => {
    expect([
      onEmptySpace(click(sidebar)),
      onEmptySpace(click(area)),
    ]).toStrictEqual([true, true]);
  });

  it("opens on no control: a tab and what is inside it, a split's box, a button or a link", () => {
    const tab = element("BUTTON", area, { role: "tab" });

    expect(
      [
        element("SPAN", tab),
        element("DIV", area, { role: "tab" }),
        element("DIV", area, {}, { splitBox: "" }),
        element("svg", element("BUTTON", sidebar)),
        element("A", sidebar, { href: "https://example.com" }),
      ].map((target) => onEmptySpace(click(target)))
    ).toStrictEqual([false, false, false, false, false]);
  });

  it("opens none for a click a control's own menu handled, or a menu the keyboard made", () => {
    expect([
      onEmptySpace(click(area, { defaultPrevented: true })),
      onEmptySpace(click(area, { button: -1 })),
    ]).toStrictEqual([false, false]);
  });
});
