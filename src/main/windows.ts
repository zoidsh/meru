import path from "node:path";

import { debounce } from "es-toolkit";

import { WINDOW_ICON } from "#core/app-identity.ts";
import type { Platform } from "#core/platform.ts";
import type { WindowControlsColors } from "#core/shell-grey.ts";
import { resolveWindowBounds } from "#core/window-bounds.ts";
import type { Rectangle, Size } from "#core/window-bounds.ts";
import type { BaseWindowOptions, PlainWindow } from "#platform/base-window.ts";
import type { Displays } from "#platform/displays.ts";

/** What the main window and a tab's own window share in how they open. */
export interface OpeningOptions {
  displays: Displays;
  /** Where it last was, if it was ever moved or resized. */
  saved: Rectangle | undefined;
  defaultSize: Size;
  minimumSize: Size;
  title: string;
  platform: Platform;
  backgroundColor: string;
  /**
   * The window controls overlay's colours, for a window whose page draws the
   * whole title bar off macOS too; without them it keeps the system's.
   */
  overlay?: WindowControlsColors | undefined;
  /**
   * With `overlay`, whether the controls are drawn: false for Linux's Hide
   * or a tiling window manager, leaving the page's title bar alone. The run
   * decides it once, so every such window passes the same.
   */
  windowControls?: boolean | undefined;
}

const titleBar = (
  isMacOS: boolean,
  overlay: WindowControlsColors | undefined,
  windowControls: boolean
): Pick<BaseWindowOptions, "titleBarStyle" | "overlay"> => {
  if (isMacOS) {
    return { titleBarStyle: "hiddenInset" };
  }

  if (!overlay) {
    return { titleBarStyle: "default" };
  }

  return windowControls
    ? { titleBarStyle: "hidden", overlay }
    : { titleBarStyle: "hidden" };
};

/**
 * The icon every window Meru or a page opens carries: on Linux Meru's, which
 * an unpacked run would otherwise show as Electron's; none on macOS and
 * Windows, which take theirs from the bundle and the executable.
 */
export const windowIcon = (platform: Platform) =>
  platform === "linux"
    ? path.join(import.meta.dirname, WINDOW_ICON)
    : undefined;

/**
 * Where a window opens and how: where it last was while that is on a screen,
 * else the default size on the primary one; on macOS with its title bar
 * hidden under the page-drawn one, and elsewhere too when given the overlay's
 * colours, the window controls drawn over the page unless the run hides them;
 * with `windowIcon`'s icon.
 */
export const openingOptions = ({
  displays,
  saved,
  defaultSize,
  minimumSize,
  title,
  platform,
  backgroundColor,
  overlay,
  windowControls = true,
}: OpeningOptions): BaseWindowOptions => {
  const icon = windowIcon(platform);

  return {
    title,
    bounds: resolveWindowBounds({
      saved,
      displays: displays.getAll(),
      defaultSize,
      minimumSize,
    }),
    minimumSize,
    backgroundColor,
    ...titleBar(platform === "darwin", overlay, windowControls),
    ...(icon !== undefined && { icon }),
  };
};

/**
 * Brings the window back, hidden or minimized: for a second launch, the Dock,
 * the tray, a notification's click or a tab in its own window clicked. In the
 * background it is only shown, never focused, so Meru never takes the
 * foreground.
 */
export const revealWindow = (
  window: Pick<
    PlainWindow,
    | "isDestroyed"
    | "isMinimized"
    | "restore"
    | "show"
    | "showInactive"
    | "focus"
  >,
  background: boolean
) => {
  if (window.isDestroyed()) {
    return;
  }

  if (window.isMinimized()) {
    window.restore();
  }

  if (background) {
    window.showInactive();
  } else {
    window.show();
    window.focus();
  }
};

/** How long a move or resize rests before where the window is gets saved. */
const KEEP_BOUNDS_MS = 500;

/**
 * Saves where the window is once a move or resize has rested; `flush` saves
 * one still waiting at once, as a close or a quit must.
 */
export const keepBounds = (
  window: Pick<PlainWindow, "onBoundsChange" | "getBounds" | "isDestroyed">,
  save: (bounds: Rectangle) => void
) => {
  const saving = debounce(() => {
    if (!window.isDestroyed()) {
      save(window.getBounds());
    }
  }, KEEP_BOUNDS_MS);

  window.onBoundsChange(saving);

  return saving;
};
