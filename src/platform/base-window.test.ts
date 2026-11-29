import type { BaseWindow } from "electron";
import { describe, expect, it } from "vitest";

import { plainWindow } from "./base-window.ts";
import type { ContextMenus } from "./context-menu.ts";

/**
 * As much of Electron's window as these tests reach. On macOS it emits
 * `hide` when its occlusion changes, not when `hide()` is called.
 */
class StandInWindow {
  readonly id = 1;
  hidden = false;
  readonly #listeners: { event: string; listener: () => void }[] = [];

  on(event: string, listener: () => void) {
    this.#listeners.push({ event, listener });
  }

  emit(event: string) {
    for (const entry of this.#listeners) {
      if (entry.event === event) {
        entry.listener();
      }
    }
  }

  hide() {
    this.hidden = true;
  }
}

const menus: ContextMenus = { popup: () => {} };

const open = () => {
  const native = new StandInWindow();
  // The stand-in has only what `plainWindow` calls of Electron's window.
  const window = plainWindow(native as unknown as BaseWindow, menus);
  let told = 0;

  window.onHide(() => {
    told += 1;
  });

  return { native, window, told: () => told };
};

describe(plainWindow, () => {
  it("tells its hide listeners when it is hidden, though Electron emits no hide for a window already covered", () => {
    const { native, window, told } = open();

    window.hide();

    expect(native.hidden).toBeTruthy();
    expect(told()).toBe(1);
  });

  it("tells them nothing when another window covers it whole, which Electron on macOS emits as hide", () => {
    const { native, told } = open();

    native.emit("hide");

    expect(told()).toBe(0);
  });
});
