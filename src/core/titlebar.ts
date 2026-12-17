import type { Platform } from "./platform.ts";

/**
 * Where the titlebar's first button, the sidebar toggle, starts: on macOS
 * clear of the traffic lights, elsewhere 8px from the window's edge. The
 * narrow sidebar takes its width from it, so the page lines up with that
 * button.
 */
export const titlebarStart = (platform: Platform) =>
  platform === "darwin" ? 80 : 8;

/**
 * The window controls overlay's width at the titlebar's height where it
 * draws all three buttons: on Linux as measured under Electron 45, on
 * Windows three of its 46px caption buttons.
 */
const OVERLAY_WIDTH: Record<Exclude<Platform, "darwin">, number> = {
  win32: 138,
  linux: 113,
};

/** The menu button Windows and Linux draw last in the titlebar, and its gap. */
const MENU_BUTTON = 28 + 4;

/** The main window's smallest size on macOS. */
const MACOS_MINIMUM = { width: 576, height: 375 };

/**
 * The main window's smallest size: on macOS the width that leaves the
 * profile row, with the sidebar hidden and every right-hand button showing,
 * room for a short-named profile clear of its arrows; elsewhere the width
 * that leaves the row as much, the titlebar starting sooner but ending
 * before the menu button and the window controls.
 */
export const mainWindowMinimumSize = (platform: Platform) =>
  platform === "darwin"
    ? MACOS_MINIMUM
    : {
        width:
          MACOS_MINIMUM.width -
          (titlebarStart("darwin") - titlebarStart(platform)) +
          MENU_BUTTON +
          OVERLAY_WIDTH[platform],
        height: MACOS_MINIMUM.height,
      };
