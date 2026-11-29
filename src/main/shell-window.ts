import type { LaunchWindow } from "#core/launch-window.ts";
import { isShellDocument } from "#core/overlay.ts";
import type { Platform } from "#core/platform.ts";
import { closeHides } from "#core/tray.ts";
import type { Displays } from "#platform/displays.ts";
import type { AppWindow, WindowFactory } from "#platform/window.ts";

import { openingOptions } from "./windows.ts";

export interface ShellWindowDeps {
  windows: WindowFactory;
  displays: Displays;
  title: string;
  url: string;
  preloadPath: string;
  isMacOS: boolean;
  background: boolean;
  /** As `launchWindow` decides; hidden, it shows once something reveals it. */
  atLaunch: LaunchWindow;
  /** The frame's colour as the theme, the tint and the selected profile have it now. */
  backgroundColor: () => string;
}

const DEFAULT_SIZE = { width: 1280, height: 800 };

/**
 * Chrome's height on macOS. A narrower width would leave the titlebar's
 * profile row, with the sidebar hidden and every right-hand button showing,
 * too narrow to show a short-named profile clear of the row's arrows.
 */
const MINIMUM_SIZE = { width: 576, height: 375 };

/**
 * Opens the shell window and shows it once its page can paint, unless Open in
 * the background keeps it hidden or minimized: on `ready-to-show`, or on
 * `did-finish-load` where that comes first, since on Wayland `ready-to-show`
 * sometimes never fires. The window is the frame's colour, which shows
 * through the shell's page until it draws, and `recolor` paints it again.
 */
export const createShellWindow = ({
  windows,
  displays,
  title,
  url,
  preloadPath,
  isMacOS,
  background,
  atLaunch,
  backgroundColor,
}: ShellWindowDeps) => {
  const window = windows.create({
    // Where the main window was is not kept: it opens at its default size.
    ...openingOptions({
      displays,
      saved: undefined,
      defaultSize: DEFAULT_SIZE,
      minimumSize: MINIMUM_SIZE,
      title,
      isMacOS,
      backgroundColor: backgroundColor(),
    }),
    preloadPath,
    contentUrl: url,
    isShellDocument,
  });

  let painted = backgroundColor();

  const recolor = () => {
    const color = backgroundColor();

    if (color !== painted && !window.isDestroyed()) {
      painted = color;
      window.setBackgroundColor(color);
    }
  };

  let isShown = false;

  const showOnce = () => {
    if (isShown || window.isDestroyed()) {
      return;
    }

    isShown = true;

    // Opening Meru again before its first paint has already shown and
    // focused it, which a background launch must not undo.
    if (atLaunch === "hidden" || window.isVisible()) {
      return;
    }

    // Shown inactive first: minimizing a window never shown leaves it off
    // the taskbar on Linux.
    if (background || atLaunch === "minimized") {
      window.showInactive();
    } else {
      window.show();
    }

    if (atLaunch === "minimized") {
      window.minimize();
    }
  };

  window.once("ready-to-show", showOnce);
  window.once("did-finish-load", showOnce);

  return { window, load: () => window.loadURL(url), recolor };
};

export interface HideOnCloseDeps {
  window: Pick<
    AppWindow,
    | "onClose"
    | "onClosed"
    | "hide"
    | "isFullScreen"
    | "leaveFullScreen"
    | "onSessionEnd"
  >;
  platform: Platform;
  /** Read at each close, as the setting may have changed. */
  trayShown: () => boolean;
  quit: () => void;
}

/**
 * Closing the window hides it where something can bring it back, until Meru
 * quits; where nothing could, closing it quits Meru, whatever tab is in a
 * window of its own, which stays there for the next launch. A quit marks
 * itself before the window closes; one that closes the windows first, as an
 * update's install does, must call `markQuitting`.
 */
export const hideOnClose = ({
  window,
  platform,
  trayShown,
  quit,
}: HideOnCloseDeps) => {
  let quitting = false;

  const markQuitting = () => {
    quitting = true;
  };

  window.onClose((event) => {
    if (!closeHides({ platform, trayShown: trayShown(), quitting })) {
      return;
    }

    event.preventDefault();

    // A full screen window hidden on macOS leaves a black screen behind:
    // https://github.com/electron/electron/issues/39572
    if (platform === "darwin" && window.isFullScreen()) {
      window.leaveFullScreen(window.hide);

      return;
    }

    window.hide();
  });
  // A tab's own window would keep Meru running with no main window.
  window.onClosed(() => {
    if (!quitting) {
      quit();
    }
  });
  // A shutdown or sign-out waits on every window that will not close.
  window.onSessionEnd(markQuitting);

  return { markQuitting };
};
