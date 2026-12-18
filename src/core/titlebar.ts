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
 * draws all three buttons: on Linux as measured under Electron 45; on
 * Windows Chromium's 45px caption buttons, the second and third each with
 * a 1px gap before it, as Electron 45 lays them out in a resizable window.
 */
const OVERLAY_WIDTH: Record<Exclude<Platform, "darwin">, number> = {
  win32: 137,
  linux: 113,
};

/** The menu button Windows and Linux draw last in the titlebar, and its gap. */
const MENU_BUTTON = 28 + 4;

/**
 * Where a titlebar's content starts and ends, as the custom properties
 * `--titlebar-start` and `--titlebar-end`. Off macOS the window controls
 * overlay sits over the titlebar, at whichever side and of whichever buttons
 * the desktop asks for, and Chromium gives its free area as
 * `titlebar-area-*`, a view's page included, falling back to the whole width
 * where none shows.
 */
export const titlebarInsets = (platform: Platform) =>
  platform === "darwin"
    ? {
        "--titlebar-start": `${titlebarStart(platform)}px`,
        "--titlebar-end": "0.5rem",
      }
    : {
        "--titlebar-start": `calc(env(titlebar-area-x, 0px) + ${titlebarStart(platform)}px)`,
        "--titlebar-end":
          "calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + 0.5rem)",
      };

/** The main window's smallest size on macOS. */
const MACOS_MINIMUM = { width: 576, height: 375 };

/**
 * The main window's smallest size: on macOS the width that leaves the
 * profile row, with the sidebar hidden and every right-hand button that
 * always shows there, room for a short-named profile clear of its arrows.
 * The Google app buttons and the out-of-office button take the row's room
 * rather than widen the window. Elsewhere it is the width that leaves the
 * row as much, the titlebar starting sooner but ending before the menu
 * button and the window controls.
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

/** A tab's own window's smallest size on macOS. */
const OWN_WINDOW_MACOS_MINIMUM = { width: 480, height: 320 };

/**
 * A tab's own window's smallest size: elsewhere than macOS the width that
 * leaves its titlebar macOS's room once the window controls take its end.
 */
export const ownWindowMinimumSize = (platform: Platform) =>
  platform === "darwin"
    ? OWN_WINDOW_MACOS_MINIMUM
    : {
        width:
          OWN_WINDOW_MACOS_MINIMUM.width -
          (titlebarStart("darwin") - titlebarStart(platform)) +
          OVERLAY_WIDTH[platform],
        height: OWN_WINDOW_MACOS_MINIMUM.height,
      };
