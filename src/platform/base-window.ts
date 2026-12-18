import { screen } from "electron";
import type { BaseWindow, BaseWindowConstructorOptions } from "electron";

import type { MenuPoint } from "#core/context-menu.ts";
import { TITLEBAR_HEIGHT, windowsOverlayHeight } from "#core/layout.ts";
import type { WindowControlsColors } from "#core/shell-grey.ts";
import type { Rectangle, Size } from "#core/window-bounds.ts";

import type { ContextMenus, PopupItem } from "./context-menu.ts";
import { viewHost } from "./view-host.ts";
import type { ViewHost } from "./view-host.ts";

/** What every window of Meru's is opened with, the main one and a tab's own. */
export interface BaseWindowOptions {
  title: string;
  bounds: Rectangle;
  minimumSize: Size;
  /**
   * `hiddenInset` keeps the macOS traffic lights over a page-drawn titlebar,
   * `hidden` the window controls overlay of Windows and Linux, in `overlay`'s
   * colours, or no controls at all without them; `default` is the system's
   * own title bar.
   */
  titleBarStyle: "default" | "hiddenInset" | "hidden";
  overlay?: WindowControlsColors;
  /** Shown where nothing has painted, as `#rrggbb`. */
  backgroundColor: string;
  /** The path of the window's icon, which only Linux is given. */
  icon?: string;
}

/**
 * The macOS traffic lights' height, as measured from a capture on macOS 27;
 * Electron offers no way to read it, and it differs between versions.
 */
const TRAFFIC_LIGHTS_HEIGHT = 14;

/**
 * Where the traffic lights go over a page-drawn titlebar: centred in its
 * height, level with its buttons, which `hiddenInset` alone sets 2 higher.
 */
const TRAFFIC_LIGHTS = {
  x: 12,
  y: (TITLEBAR_HEIGHT - TRAFFIC_LIGHTS_HEIGHT) / 2,
};

/** Electron's options for one, hidden until shown. */
export const baseWindowOptions = (
  options: BaseWindowOptions
): BaseWindowConstructorOptions => ({
  title: options.title,
  ...options.bounds,
  minWidth: options.minimumSize.width,
  minHeight: options.minimumSize.height,
  show: false,
  titleBarStyle: options.titleBarStyle,
  ...(options.titleBarStyle === "hiddenInset" && {
    trafficLightPosition: TRAFFIC_LIGHTS,
  }),
  ...(options.titleBarStyle === "hidden" &&
    options.overlay && {
      titleBarOverlay: { ...options.overlay, height: TITLEBAR_HEIGHT },
    }),
  backgroundColor: options.backgroundColor,
  ...(options.icon !== undefined && { icon: options.icon }),
  // Windows and Linux show the application menu's bar only while Alt is held
  // or after it is pressed, so the content keeps its height; under the
  // overlay never, while its accelerators still work.
  autoHideMenuBar: true,
});

/**
 * Named after the sign of AppKit's `deltaX`, so `left` is the swipe that goes
 * back.
 */
export type SwipeDirection = "up" | "right" | "down" | "left";

const SWIPE_DIRECTIONS = new Set<string>(["up", "right", "down", "left"]);

const isSwipeDirection = (direction: string): direction is SwipeDirection =>
  SWIPE_DIRECTIONS.has(direction);

/** What every window of Meru's offers, whatever it holds. */
export interface PlainWindow {
  /** What views are put in it by. */
  readonly host: ViewHost;
  show: () => void;
  showInactive: () => void;
  hide: () => void;
  focus: () => void;
  /** Whether keys go to this window, which an inactive app never is. */
  isFocused: () => boolean;
  isVisible: () => boolean;
  isMinimized: () => boolean;
  minimize: () => void;
  restore: () => void;
  setTitle: (title: string) => void;
  setBackgroundColor: (color: string) => void;
  /** Paints the window controls overlay, which a window opened without one ignores. */
  setWindowControlsColors: (colors: WindowControlsColors) => void;
  getBounds: () => Rectangle;
  /** The area child views are laid out in, below any menu bar. */
  getContentAreaSize: () => Size;
  onContentAreaResize: (listener: () => void) => void;
  /** Told as it is moved or resized. */
  onBoundsChange: (listener: () => void) => void;
  /** Told as it is asked to close; `preventDefault` keeps it open. */
  onClose: (listener: (event: { preventDefault: () => void }) => void) => void;
  /** Told once it has closed. */
  onClosed: (listener: () => void) => void;
  /** Told when it becomes the window keys go to. */
  onFocus: (listener: () => void) => void;
  /** Told when keys stop going to it. */
  onBlur: (listener: () => void) => void;
  /** Told when `hide` hides it, as closing the main window does. */
  onHide: (listener: () => void) => void;
  /** Windows alone: the session ends, for a shutdown, restart or sign-out. */
  onSessionEnd: (listener: () => void) => void;
  /**
   * macOS alone: AppKit's navigation swipe over it, which a three-finger
   * trackpad swipe sends, and mouse drivers such as Logi Options+ for their
   * back and forward buttons.
   */
  onSwipe: (listener: (direction: SwipeDirection) => void) => void;
  /** Closes it at once, asking nothing. */
  destroy: () => void;
  isDestroyed: () => boolean;
  /** A native menu at `at` in its content area, or at the pointer. */
  showContextMenu: (items: readonly PopupItem[], at?: MenuPoint) => void;
  /** The application menu at `at` in its content area, or closed if open there. */
  toggleApplicationMenu: (at: MenuPoint) => void;
}

/**
 * Keeps a Windows window's controls overlay from ending below its titlebar,
 * for the scale of the screen it is on and whether it is maximized, both of
 * which change while it is open.
 */
const fitWindowsOverlay = (window: BaseWindow) => {
  let height: number | undefined;
  const fit = () => {
    if (window.isDestroyed()) {
      return;
    }

    const next = windowsOverlayHeight(
      screen.getDisplayMatching(window.getBounds()).scaleFactor,
      window.isMaximized()
    );

    if (next !== height) {
      height = next;
      window.setTitleBarOverlay({ height });
    }
  };

  fit();

  // Maximizing and restoring resize the window too.
  window.on("resize", fit);
  window.on("move", fit);

  screen.on("display-metrics-changed", fit);
  window.once("closed", () => {
    screen.off("display-metrics-changed", fit);
  });
};

export const plainWindow = (
  window: BaseWindow,
  menus: ContextMenus,
  /** Whether it opened with the window controls overlay, which Electron refuses to paint otherwise. */
  hasOverlay = false
): PlainWindow => {
  // Electron's own `hide` event on macOS follows the window's occlusion: it
  // fires when another window covers it whole, and not at all when a window
  // already covered is hidden.
  const hidden: (() => void)[] = [];
  // A closing window and its root view can still fire as it goes, and every
  // getter of a destroyed window throws "Object has been destroyed".
  const whileAlive = (listener: () => void) => () => {
    if (!window.isDestroyed()) {
      listener();
    }
  };

  if (hasOverlay && process.platform === "win32") {
    fitWindowsOverlay(window);
  }

  return {
    host: viewHost(window),
    show: () => window.show(),
    showInactive: () => window.showInactive(),
    hide: () => {
      window.hide();

      for (const listener of hidden) {
        listener();
      }
    },
    focus: () => window.focus(),
    isFocused: () => window.isFocused(),
    isVisible: () => window.isVisible(),
    isMinimized: () => window.isMinimized(),
    minimize: () => window.minimize(),
    restore: () => window.restore(),
    setTitle: (title) => window.setTitle(title),
    setBackgroundColor: (color) => window.setBackgroundColor(color),
    setWindowControlsColors: (colors) => {
      if (hasOverlay) {
        window.setTitleBarOverlay(colors);
      }
    },
    getBounds: () => window.getBounds(),
    // The root view rather than the window's content size, which on Windows
    // changes after a hidden window is first shown with no `resize`.
    getContentAreaSize: () => {
      if (window.isDestroyed()) {
        return { width: 0, height: 0 };
      }

      const { width, height } = window.contentView.getBounds();

      return { width, height };
    },
    onContentAreaResize: (listener) => {
      window.contentView.on("bounds-changed", whileAlive(listener));
    },
    onBoundsChange: (listener) => {
      window.on("resize", whileAlive(listener));
      window.on("move", whileAlive(listener));
    },
    onClose: (listener) => {
      window.on("close", listener);
    },
    onClosed: (listener) => {
      window.on("closed", listener);
    },
    onFocus: (listener) => {
      window.on("focus", whileAlive(listener));
    },
    onBlur: (listener) => {
      window.on("blur", whileAlive(listener));
    },
    onHide: (listener) => {
      hidden.push(listener);
    },
    onSessionEnd: (listener) => {
      window.on("session-end", listener);
    },
    onSwipe: (listener) => {
      if (process.platform !== "darwin") {
        return;
      }

      window.on("swipe", (_event, direction) => {
        if (!window.isDestroyed() && isSwipeDirection(direction)) {
          listener(direction);
        }
      });
    },
    destroy: () => {
      if (!window.isDestroyed()) {
        window.destroy();
      }
    },
    isDestroyed: () => window.isDestroyed(),
    showContextMenu: (items, at) => {
      menus.popup(window, items, at);
    },
    toggleApplicationMenu: (at) => {
      menus.toggleApplicationMenu(window, at);
    },
  };
};
