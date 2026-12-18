import type { ElectronApplication, Page } from "@playwright/test";

import {
  clickMenuItem,
  expect,
  findOverlayDocument,
  findPage,
  test,
  writeState,
} from "./lib/app.ts";
import { findTitlebar } from "./lib/own-window.ts";
import { openSettings, SETTINGS_URL } from "./lib/settings.ts";
import { CALENDAR_TITLE, NEXT_WEEK_PATH } from "./lib/stand-in.ts";

interface Point {
  x: number;
  y: number;
}

type Answer = "pending" | "refuse" | { id: number; direction: string };

/**
 * A two-finger swipe's start over the window showing the page at `url`, as
 * the addon hands it to main: at `at` in that window's content, or in the
 * middle of the page's view. It answers what main said.
 */
const beginSwipe = (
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
const endSwipe = (app: ElectronApplication, committed: boolean) =>
  app.evaluate((_electron, released) => {
    const swipe = Reflect.get(globalThis, "meruTestSwipe") as {
      end: (committed: boolean) => void;
    };

    swipe.end(released);
  }, committed);

const pageId = (app: ElectronApplication, url: string) =>
  app.evaluate(
    ({ webContents }, wanted) =>
      webContents
        .getAllWebContents()
        .find((contents) => contents.getURL().startsWith(wanted))?.id,
    url
  );

/** Where the main window's overlay view sits while it shows. */
const overlayBounds = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows();

    return window?.contentView.children
      .map((child) => child as Electron.WebContentsView)
      .find(
        (child) =>
          child.webContents.mainFrame.name === "meru-overlay" &&
          child.getVisible()
      )
      ?.getBounds();
  });

test("a two-finger swipe over the main window's page goes back once released past the commit point, and is refused without history, over the titlebar, over the toast and under a card", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "c", app: "calendar", url: standIn.calendarUrl, title: "" },
        ],
        selectedTabId: "c",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const overlay = await findOverlayDocument(app);
  const bar = shell.getByRole("banner", { name: "Title bar" });
  const back = bar.getByRole("button", { name: "Back" });
  const forward = bar.getByRole("button", { name: "Forward" });
  const calendar = await findPage(app, standIn.calendarUrl);
  const url = standIn.calendarUrl;

  expect(await beginSwipe(app, url, "left")).toBe("refuse");

  await calendar.getByRole("link", { name: "Next week" }).click();
  await expect(calendar).toHaveURL(new URL(NEXT_WEEK_PATH, url).href);
  await expect(back).toBeEnabled();

  expect(await beginSwipe(app, url, "left", { x: 400, y: 10 })).toBe("refuse");

  await clickMenuItem(app, "tab.bookmark", url);
  await expect(
    overlay.getByText(`Bookmarked ${CALENDAR_TITLE}`, { exact: true })
  ).toBeVisible();

  const toast = await overlayBounds(app);

  expect(toast).toBeDefined();
  expect(
    await beginSwipe(app, url, "left", {
      x: (toast?.x ?? 0) + (toast?.width ?? 0) / 2,
      y: (toast?.y ?? 0) + (toast?.height ?? 0) / 2,
    })
  ).toBe("refuse");

  const id = await pageId(app, url);

  expect(await beginSwipe(app, url, "left")).toStrictEqual({
    id,
    direction: "left",
  });

  await endSwipe(app, false);
  await expect(calendar).toHaveURL(new URL(NEXT_WEEK_PATH, url).href);

  expect(await beginSwipe(app, url, "left")).toStrictEqual({
    id,
    direction: "left",
  });

  await endSwipe(app, true);
  await expect(back).toBeDisabled();
  await expect(forward).toBeEnabled();

  await clickMenuItem(app, "app.open");
  await expect(overlay.getByRole("dialog", { name: "New tab" })).toBeVisible();

  expect(await beginSwipe(app, url, "right")).toBe("refuse");
});

test("a two-finger swipe acts on the split's pane under the pointer and in a tab's own window, and never over Settings", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const second = `${standIn.driveUrl}?second`;

  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "d1", app: "drive", url: standIn.driveUrl, title: "" },
          { id: "d2", app: "drive", url: second, title: "" },
          {
            id: "c",
            app: "calendar",
            url: standIn.calendarUrl,
            title: "",
            ownWindow: true,
          },
        ],
        selectedTabId: "d1",
        splits: [
          {
            root: {
              direction: "row",
              children: [
                { size: 0.5, pane: "d1" },
                { size: 0.5, pane: "d2" },
              ],
            },
          },
        ],
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();

  await findPage(app, "meru-app:");
  await findTitlebar(app);

  const right = await findPage(app, second);

  await expect
    .poll(() => app.windows().some((page) => page.url() === standIn.driveUrl))
    .toBe(true);

  const left = app
    .windows()
    .find((page) => page.url() === standIn.driveUrl) as Page;

  await Promise.all(
    [left, right].map((pane) =>
      pane.evaluate(() => {
        history.pushState(null, "", "#later");
      })
    )
  );

  // The left pane holds the focus; the swipe goes to the one under it.
  expect(await beginSwipe(app, second, "left")).toStrictEqual({
    id: await pageId(app, second),
    direction: "left",
  });

  await endSwipe(app, true);
  await expect(right).toHaveURL(second);
  await expect(left).toHaveURL(`${standIn.driveUrl}#later`);

  const calendar = await findPage(app, standIn.calendarUrl);

  await calendar.getByRole("link", { name: "Next week" }).click();
  await expect(calendar).toHaveURL(
    new URL(NEXT_WEEK_PATH, standIn.calendarUrl).href
  );

  expect(await beginSwipe(app, standIn.calendarUrl, "left")).toStrictEqual({
    id: await pageId(app, standIn.calendarUrl),
    direction: "left",
  });

  await endSwipe(app, true);
  await expect(calendar).toHaveURL(standIn.calendarUrl);

  await openSettings(app);

  expect(await beginSwipe(app, SETTINGS_URL, "left")).toBe("refuse");
});
