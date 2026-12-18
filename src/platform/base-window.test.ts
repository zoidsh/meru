import type { BaseWindow } from "electron";
import { describe, expect, it } from "vitest";

import { baseWindowOptions, plainWindow } from "./base-window.ts";
import type { BaseWindowOptions } from "./base-window.ts";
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

const menus: ContextMenus = {
  popup: () => {},
  toggleApplicationMenu: () => {},
};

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

const OPTIONS: BaseWindowOptions = {
  title: "Meru",
  bounds: { x: 10, y: 20, width: 1280, height: 800 },
  minimumSize: { width: 576, height: 375 },
  titleBarStyle: "hiddenInset",
  backgroundColor: "#ebebeb",
};

describe(baseWindowOptions, () => {
  it("on macOS, insets the traffic lights level with the titlebar's buttons", () => {
    expect(baseWindowOptions(OPTIONS)).toStrictEqual({
      title: "Meru",
      x: 10,
      y: 20,
      width: 1280,
      height: 800,
      minWidth: 576,
      minHeight: 375,
      show: false,
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 12, y: 13 },
      backgroundColor: "#ebebeb",
      autoHideMenuBar: true,
    });
  });

  it("with the overlay, draws the window controls over the titlebar's height in its colours", () => {
    const options = baseWindowOptions({
      ...OPTIONS,
      titleBarStyle: "hidden",
      overlay: { color: "#d7e3ff", symbolColor: "#101c33" },
    });

    expect([
      options.titleBarStyle,
      options.titleBarOverlay,
      options.trafficLightPosition,
      options.autoHideMenuBar,
    ]).toStrictEqual([
      "hidden",
      { color: "#d7e3ff", symbolColor: "#101c33", height: 40 },
      undefined,
      true,
    ]);
  });

  it("hidden without the overlay's colours, draws no window controls at all", () => {
    const options = baseWindowOptions({ ...OPTIONS, titleBarStyle: "hidden" });

    expect([options.titleBarStyle, options.titleBarOverlay]).toStrictEqual([
      "hidden",
      undefined,
    ]);
  });

  it("hands Electron the icon it is given", () => {
    expect(baseWindowOptions({ ...OPTIONS, icon: "/meru/icon.png" }).icon).toBe(
      "/meru/icon.png"
    );
  });

  it("with the system's frame, sets no overlay", () => {
    const options = baseWindowOptions({ ...OPTIONS, titleBarStyle: "default" });

    expect([options.titleBarStyle, options.titleBarOverlay]).toStrictEqual([
      "default",
      undefined,
    ]);
  });
});
