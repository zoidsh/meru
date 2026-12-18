import type { ElectronApplication } from "@playwright/test";

export interface Point {
  x: number;
  y: number;
}

export type Answer = "pending" | "refuse" | { id: number; direction: string };

/**
 * A two-finger swipe's start over the window showing the page at `url`, as
 * the addon hands it to main: at `at` in that window's content, or in the
 * middle of the page's view. It answers what main said.
 */
export const beginSwipe = (
  app: ElectronApplication,
  url: string,
  direction: "left" | "right",
  at?: Point
) =>
  app.evaluate(
    ({ BaseWindow }, wanted) => {
      for (const window of BaseWindow.getAllWindows()) {
        const views = window.contentView.children.map(
          (view) => view as Electron.WebContentsView
        );
        const holder = views.find(
          (view) =>
            "webContents" in view &&
            view.webContents.getURL().startsWith(wanted.url)
        );
        // A window that is its own page, as Settings is, holds no view of it.
        const own =
          "webContents" in window &&
          (window as Electron.BrowserWindow).webContents
            .getURL()
            .startsWith(wanted.url);

        if (holder || own) {
          const bounds = holder?.getBounds() ?? {
            ...window.getContentBounds(),
            x: 0,
            y: 0,
          };
          const swipe = Reflect.get(globalThis, "meruTestSwipe") as {
            begin: (start: object) => unknown;
          };
          const answer = swipe.begin({
            window: window.getNativeWindowHandle(),
            x: wanted.at?.x ?? bounds.x + bounds.width / 2,
            y: wanted.at?.y ?? bounds.y + bounds.height / 2,
            direction: wanted.direction,
          });

          return typeof answer === "object"
            ? {
                id: (answer as { id: number }).id,
                direction: (answer as { direction: string }).direction,
              }
            : answer;
        }
      }

      throw new Error(`No window shows ${wanted.url}`);
    },
    { url, direction, at }
  ) as Promise<Answer>;

/** The release of the swipe main last tracked, past AppKit's commit point or not. */
export const endSwipe = (app: ElectronApplication, committed: boolean) =>
  app.evaluate((_electron, released) => {
    const swipe = Reflect.get(globalThis, "meruTestSwipe") as {
      end: (committed: boolean) => void;
    };

    swipe.end(released);
  }, committed);

export const pageId = (app: ElectronApplication, url: string) =>
  app.evaluate(
    ({ webContents }, wanted) =>
      webContents
        .getAllWebContents()
        .find((contents) => contents.getURL().startsWith(wanted))?.id,
    url
  );
