import { app } from "electron";

import { hoveredLinkScript } from "#core/hovered-link.ts";
import type { ShownLink } from "#core/shown-link.ts";

/**
 * The world the pill's script runs in: neither the page's (0) nor the one
 * Electron gives a preload (999), so neither sees what the script keeps.
 */
const HOVERED_LINK_WORLD = 1026;

/** A change of the link under the pointer in a page. */
export interface HoveredLink {
  webContentsId: number;
  /** The page's main frame's URL now. */
  pageUrl: string;
  /** Where the link leads, or `""` once the pointer is on none. */
  targetUrl: string;
  /** Shows `pill` in the page's top document, dark or light, or hides it. */
  draw: (pill: ShownLink | undefined, dark: boolean) => Promise<void>;
}

export interface HoveredLinks {
  /**
   * Tells `listener` of each change Chromium reports in any web contents of
   * the app, a link in a sub-frame included: whose it is, and whether it gets
   * a pill, is the listener's to decide.
   */
  watch: (listener: (link: HoveredLink) => void) => void;
}

export const createHoveredLinks = (): HoveredLinks => ({
  watch: (listener) => {
    app.on("web-contents-created", (_event, contents) => {
      contents.on("update-target-url", (_targetEvent, targetUrl) => {
        listener({
          webContentsId: contents.id,
          pageUrl: contents.getURL(),
          targetUrl,
          draw: async (pill, dark) => {
            await contents.executeJavaScriptInIsolatedWorld(
              HOVERED_LINK_WORLD,
              [{ code: hoveredLinkScript(pill, dark) }]
            );
          },
        });
      });
    });
  },
});
