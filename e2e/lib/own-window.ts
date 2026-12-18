import type { ElectronApplication, Page } from "@playwright/test";

import {
  OWN_WINDOW_CARD_FRAME_PREFIX,
  OWN_WINDOW_FIND_FRAME_PREFIX,
  OWN_WINDOW_FRAME_PREFIX,
} from "#core/own-window.ts";

import { expect } from "./app.ts";

/**
 * Each tab's own window: where it is, whether it shows, and each view in
 * it, its page or document's name, where it sits and whether it shows.
 */
export const readOwnWindows = (app: ElectronApplication) =>
  app.evaluate(({ BaseWindow, BrowserWindow }) =>
    BaseWindow.getAllWindows()
      .filter(
        (window) => !(window instanceof BrowserWindow) && !window.isDestroyed()
      )
      .map((window) => ({
        bounds: window.getBounds(),
        visible: window.isVisible(),
        // A view can stay in its window a moment after its web contents went.
        views: window.contentView.children.flatMap((view) => {
          const { webContents } = view as Partial<Electron.WebContentsView>;

          return webContents && !webContents.isDestroyed()
            ? [
                {
                  url: webContents.getURL(),
                  name: webContents.mainFrame.name,
                  bounds: view.getBounds(),
                  visible: view.getVisible(),
                },
              ]
            : [];
        }),
      }))
  );

/** The titlebar document of the tab's own window, which the shell draws into. */
export const findTitlebar = (app: ElectronApplication) =>
  findDocument(app, OWN_WINDOW_FRAME_PREFIX);

/** The find bar document of the tab's own window, while its bar is open. */
export const findWindowFind = (app: ElectronApplication) =>
  findDocument(app, OWN_WINDOW_FIND_FRAME_PREFIX);

/** The card document of the tab's own window (Downloads, or the screen picker), while one is open there. */
export const findWindowCard = (app: ElectronApplication) =>
  findDocument(app, OWN_WINDOW_CARD_FRAME_PREFIX);

/** Whether the tab's own window has a card document over its page. */
export const windowCardOpen = async (app: ElectronApplication) => {
  const [window] = await readOwnWindows(app);

  return (
    window?.views.some((view) =>
      view.name.startsWith(OWN_WINDOW_CARD_FRAME_PREFIX)
    ) ?? false
  );
};

const findDocument = async (app: ElectronApplication, prefix: string) => {
  let found: Page | undefined;

  await expect
    .poll(async () => {
      const blank = app
        .windows()
        .filter((page) => !page.isClosed() && page.url() === "about:blank");
      const names = await Promise.all(
        blank.map((page) => page.evaluate(() => window.name).catch(() => ""))
      );

      found = blank[names.findIndex((name) => name.startsWith(prefix))];

      return found !== undefined;
    })
    .toBe(true);

  return found as Page;
};
