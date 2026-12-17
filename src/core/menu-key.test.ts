import { describe, expect, it } from "vitest";

import { readMenuKey } from "./menu-key.ts";
import type { MenuKeyInput, MenuKeyState } from "./menu-key.ts";

const down = (key: string, more: Partial<MenuKeyInput> = {}): MenuKeyInput => ({
  type: "keyDown",
  key,
  control: false,
  shift: false,
  meta: false,
  isAutoRepeat: false,
  isComposing: false,
  ...more,
});

const up = (key: string, more: Partial<MenuKeyInput> = {}): MenuKeyInput =>
  down(key, { ...more, type: "keyUp" });

/** How many times the inputs, in order, open the menu. */
const opened = (inputs: readonly MenuKeyInput[]) => {
  let state: MenuKeyState = "idle";
  let count = 0;

  for (const input of inputs) {
    const read = readMenuKey(state, input);

    ({ state } = read);
    count += read.opens ? 1 : 0;
  }

  return count;
};

describe(readMenuKey, () => {
  it("a bare tap of Alt opens the menu on its release", () => {
    expect(readMenuKey("idle", down("Alt")).opens).toBeFalsy();
    expect(opened([down("Alt"), up("Alt")])).toBe(1);
  });

  it("F10 opens it as it is pressed", () => {
    expect(readMenuKey("idle", down("F10")).opens).toBeTruthy();
    expect(opened([down("F10"), up("F10")])).toBe(1);
  });

  it("F10 held until it repeats opens it once", () => {
    expect(
      opened([down("F10"), down("F10", { isAutoRepeat: true }), up("F10")])
    ).toBe(1);
  });

  it("Shift+F10, the context menu's key, and Ctrl+F10 do not", () => {
    expect(opened([down("F10", { shift: true }), up("F10")])).toBe(0);
    expect(opened([down("F10", { control: true }), up("F10")])).toBe(0);
  });

  it("Alt+Tab and Alt with a letter do not", () => {
    expect(opened([down("Alt"), down("Tab"), up("Tab"), up("Alt")])).toBe(0);
    expect(opened([down("Alt"), down("f"), up("f"), up("Alt")])).toBe(0);
  });

  it("the Ctrl+Alt that AltGr sends on Windows does not, nor AltGr on Linux", () => {
    expect(
      opened([
        down("Control"),
        down("Alt", { control: true }),
        down("@", { control: true }),
        up("@", { control: true }),
        up("Alt", { control: true }),
        up("Control"),
      ])
    ).toBe(0);
    expect(opened([down("AltGraph"), up("AltGraph")])).toBe(0);
  });

  it("Alt with Shift or Meta held does not", () => {
    expect(opened([down("Alt", { shift: true }), up("Alt")])).toBe(0);
    expect(opened([down("Alt", { meta: true }), up("Alt")])).toBe(0);
  });

  it("Alt held until it repeats is no tap", () => {
    expect(
      opened([down("Alt"), down("Alt", { isAutoRepeat: true }), up("Alt")])
    ).toBe(0);
  });

  it("Alt held over a mouse press is no tap", () => {
    expect(
      opened([
        down("Alt"),
        { type: "mouseDown" },
        { type: "mouseUp" },
        up("Alt"),
      ])
    ).toBe(0);
  });

  it("keys an input method is composing with open nothing and end the tap", () => {
    expect(
      opened([
        down("Alt", { isComposing: true }),
        up("Alt", { isComposing: true }),
      ])
    ).toBe(0);
    expect(opened([down("Alt"), up("Alt", { isComposing: true })])).toBe(0);
    expect(opened([down("F10", { isComposing: true })])).toBe(0);
  });

  it("a release with nothing pressed opens nothing, as after a blur resets the state", () => {
    expect(opened([up("Alt")])).toBe(0);
  });

  it("a rawKeyDown leaves the state alone, so a press is never read twice", () => {
    expect(
      opened([{ ...down("Alt"), type: "rawKeyDown" }, down("Alt"), up("Alt")])
    ).toBe(1);
    expect(
      readMenuKey("alt-alone", { ...down("x"), type: "rawKeyDown" })
    ).toStrictEqual({
      state: "alt-alone",
      opens: false,
    });
  });

  it("two taps open it twice", () => {
    expect(opened([down("Alt"), up("Alt"), down("Alt"), up("Alt")])).toBe(2);
  });
});
