import type { Platform } from "./platform.ts";
import { sidebarWidth } from "./sidebar.ts";
import type { SidebarState } from "./sidebar.ts";
import type { Rectangle, Size } from "./window-bounds.ts";

/** Main places the content view below it and the shell draws it this tall. */
export const TITLEBAR_HEIGHT = 40;

/**
 * The height to ask Electron for the window controls overlay on Windows, so
 * that it ends no lower than the titlebar, whose bottom is the page's top.
 * In a restored window Electron 45 places the overlay 1px below the window's
 * top and 1px shorter than asked; its layer's top snaps to the nearest
 * physical pixel and its height rounds up, so where 1px is a fraction of a
 * pixel, as at 150%, 175% and 250%, the overlay ends a pixel into the page.
 * Ending above the titlebar's bottom shows nothing, the titlebar under it
 * being the same colour. Maximized, Electron places it at the top at the full height.
 */
export const windowsOverlayHeight = (
  scaleFactor: number,
  maximized: boolean
) => {
  if (maximized) {
    return TITLEBAR_HEIGHT;
  }

  const titlebarBottom = Math.round(TITLEBAR_HEIGHT * scaleFactor);
  const top = Math.round(scaleFactor);
  const bottom = (height: number) =>
    top + Math.ceil((height - 1) * scaleFactor);
  let height = TITLEBAR_HEIGHT;

  while (height > 1 && bottom(height) > titlebarBottom) {
    height -= 1;
  }

  return height;
};

/** The trial footer, along the shell below the page, as tall as the titlebar. */
export const TRIAL_FOOTER_HEIGHT = TITLEBAR_HEIGHT;

/** What of the shell's chrome is drawn around the page. */
export interface ShellFrame {
  sidebar: SidebarState;
  /** The trial footer shows below the page. */
  trialFooter: boolean;
}

export interface ViewFrame {
  /** Kept free around the view, below the titlebar and beside the sidebar. */
  inset: { top: number; right: number; bottom: number; left: number };
  radius: number;
}

/**
 * How the view sits in its area: inset from the window's right and bottom
 * edges, and from its left while the sidebar is hidden, flush with the
 * titlebar, the sidebar and the trial footer, with rounded corners. Main
 * places the view by it and the shell draws its chrome by it.
 */
export const viewFrame = ({ sidebar, trialFooter }: ShellFrame): ViewFrame => ({
  inset: {
    top: 0,
    right: 8,
    bottom: trialFooter ? 0 : 8,
    left: sidebar === "hidden" ? 8 : 0,
  },
  radius: 8,
});

/** Where the content view sits in a window's content area. */
export const contentViewBounds = (
  contentSize: Size,
  frame: ShellFrame,
  platform: Platform
): Rectangle => {
  const { inset } = viewFrame(frame);
  const x = sidebarWidth(frame.sidebar, platform) + inset.left;
  const y = TITLEBAR_HEIGHT + inset.top;
  const footer = frame.trialFooter ? TRIAL_FOOTER_HEIGHT : 0;

  return {
    x,
    y,
    width: Math.max(0, contentSize.width - x - inset.right),
    height: Math.max(0, contentSize.height - y - inset.bottom - footer),
  };
};
