import { readFile } from "node:fs/promises";
import path from "node:path";

import { chromium } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import { delay } from "es-toolkit";

import { FIND_INSET } from "#core/find.ts";
import {
  OWN_WINDOW_CARD_FRAME_PREFIX,
  OWN_WINDOW_FIND_FRAME_PREFIX,
  OWN_WINDOW_FRAME_PREFIX,
  ownWindowFrameName,
} from "#core/own-window.ts";

import {
  chooseContextMenuItem,
  clickMenuItem,
  openContextMenu,
  readMenuItem,
  shownLabel,
  expect,
  findOverlayDocument,
  findPage,
  readState,
  readUnreadTotal,
  readViews,
  test,
  writeSettings,
  writeState,
} from "./lib/app.ts";
import { KEYS } from "./lib/keys.ts";
import type { Key } from "./lib/keys.ts";
import {
  findTitlebar,
  findWindowCard,
  findWindowFind,
  readOwnWindows,
} from "./lib/own-window.ts";
import {
  confirmRemovals,
  openSettings,
  pollAll,
  removeProfileInSettings,
} from "./lib/settings.ts";
import type { StandIn } from "./lib/stand-in.ts";
import {
  ANY_SESSION,
  CALENDAR_TITLE,
  DRIVE_TITLE,
  FIND_MATCHES,
  FIND_WORD,
  NEXT_WEEK_PATH,
  POPOUT_PATH,
  POPOUT_TITLE,
  STAND_IN_TITLE,
  listing,
  message,
  messageLink,
} from "./lib/stand-in.ts";

const isMacOS = process.platform === "darwin";

interface StoredTab {
  id: string;
  pinned?: unknown;
  ownWindow?: unknown;
  windowBounds?: unknown;
}

/**
 * Gmail, Calendar, selected, and Drive, with `fields` added to the profile
 * and `gmail` to Gmail's tab.
 */
const seed = (
  userDataDir: string,
  standIn: StandIn,
  fields: object = {},
  gmail: object = {}
) =>
  writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "", ...gmail },
          { id: "c", app: "calendar", url: standIn.calendarUrl, title: "" },
          { id: "d", app: "drive", url: standIn.driveUrl, title: "" },
        ],
        selectedTabId: "c",
        ...fields,
      },
    ],
    selectedProfileId: "p",
  });

const launch = async (
  launchApp: () => Promise<ElectronApplication>,
  userDataDir: string,
  standIn: StandIn
) => {
  await seed(userDataDir, standIn);

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const calendar = await findPage(app, standIn.calendarUrl);

  return { app, shell, calendar };
};

/** The page in the one own window, or none. */
const ownWindowPage = async (app: ElectronApplication) => {
  const [window] = await readOwnWindows(app);

  return window?.views.find((view) => view.name === "")?.url;
};

/**
 * `key` in the page whose URL or document whose name starts with `target`,
 * as the system hands keys to it, so its view hears them first.
 */
const press = (
  app: ElectronApplication,
  target: string,
  { keyCode, modifiers }: Key
) =>
  app.evaluate(
    ({ webContents }, request) => {
      const page = webContents
        .getAllWebContents()
        .find(
          (candidate) =>
            candidate.getURL().startsWith(request.target) ||
            candidate.mainFrame.name.startsWith(request.target)
        );

      for (const type of ["keyDown", "keyUp"] as const) {
        page?.sendInputEvent({
          type,
          keyCode: request.keyCode,
          modifiers: request.modifiers,
        });
      }
    },
    { target, keyCode, modifiers }
  );

/**
 * Lets `document.hasFocus()` in the page say whether it holds Chromium's
 * keyboard focus, which Playwright otherwise makes every page claim.
 */
const followRealFocus = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page);

  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });

  return () => page.evaluate(() => document.hasFocus()).catch(() => false);
};

/** The zoom factor of the page whose URL starts with `url`, to a thousandth. */
const zoomOf = (app: ElectronApplication, url: string) =>
  app.evaluate(({ webContents }, wanted) => {
    const factor = webContents
      .getAllWebContents()
      .find((candidate) => candidate.getURL().startsWith(wanted))
      ?.getZoomFactor();

    return factor === undefined ? undefined : Math.round(factor * 1000) / 1000;
  }, url);

/**
 * The own window's find bar view, last over its page, and where it goes:
 * `FIND_INSET` in from the page's top right, as their top right corners.
 */
const ownWindowFindPlace = async (app: ElectronApplication) => {
  const [window] = await readOwnWindows(app);
  const views = window?.views ?? [];
  const page = views.find((view) => view.name === "")?.bounds;
  const last = views.at(-1);

  return {
    last: last?.name.startsWith(OWN_WINDOW_FIND_FRAME_PREFIX),
    bar: last && {
      right: last.bounds.x + last.bounds.width,
      top: last.bounds.y,
    },
    goes: page && {
      right: page.x + page.width - FIND_INSET,
      top: page.y + FIND_INSET,
    },
  };
};

/** Whether the main window's overlay view shows. */
const overlayShown = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().some((window) =>
      window.contentView.children.some(
        (view) =>
          (view as Electron.WebContentsView).webContents?.mainFrame.name ===
            "meru-overlay" && view.getVisible()
      )
    )
  );

/** Whether the own window has a find bar view. */
const ownWindowFindOpen = async (app: ElectronApplication) => {
  const [window] = await readOwnWindows(app);

  return (
    window?.views.some((view) =>
      view.name.startsWith(OWN_WINDOW_FIND_FRAME_PREFIX)
    ) ?? false
  );
};

/** Whether the own window has a Downloads card view. */
const ownWindowCardOpen = async (app: ElectronApplication) => {
  const [window] = await readOwnWindows(app);

  return (
    window?.views.some((view) =>
      view.name.startsWith(OWN_WINDOW_CARD_FRAME_PREFIX)
    ) ?? false
  );
};

const findParts = (document: Page) => {
  const bar = document.getByRole("search", { name: "Find in page" });

  return {
    bar,
    field: bar.getByRole("textbox", { name: "Find in page" }),
    count: bar.getByText(/^\d+\/\d+$/u),
  };
};

const menuEnabled = async (app: ElectronApplication, id: string) => {
  const { enabled } = await readMenuItem(app, id);

  return enabled;
};

const tab = (shell: Page, title: string) =>
  shell.getByRole("tablist", { name: "Tabs" }).getByRole("tab", {
    name: title,
    exact: true,
  });

const storedTab = async (userDataDir: string, tabId: string) => {
  const { profiles } = await readState<{
    profiles: { tabs: StoredTab[]; selectedTabId: string }[];
  }>(userDataDir);

  return profiles[0]?.tabs.find((each) => each.id === tabId);
};

/** A tab's field as stored, the Calendar tab's unless named. */
const storedField = async (
  userDataDir: string,
  field: "ownWindow" | "windowBounds",
  tabId = "c"
) => {
  const stored = await storedTab(userDataDir, tabId);

  return stored?.[field];
};

const ownWindowCount = async (app: ElectronApplication) => {
  const windows = await readOwnWindows(app);

  return windows.length;
};

const firstWindowBounds = async (app: ElectronApplication) => {
  const [window] = await readOwnWindows(app);

  return window?.bounds;
};

/**
 * The shell's page loaded again after its process died, and what closes
 * the connection reaching it. Playwright holds a page whose process crashed
 * as crashed for good, though Chromium loads it again in the same target, so
 * it is reached over a connection of its own, made once main has it loaded:
 * one made while it is still gone holds it crashed in turn.
 */
const reachShell = async (app: ElectronApplication, userDataDir: string) => {
  await expect
    .poll(() =>
      app.evaluate(({ webContents }) => {
        const shell = webContents
          .getAllWebContents()
          .find((contents) => contents.getURL().startsWith("meru-app:"));

        return shell && !shell.isCrashed() && !shell.isLoading()
          ? shell.executeJavaScript("document.readyState").catch(() => "gone")
          : "gone";
      })
    )
    .toBe("complete");

  // Chromium writes the port it picked there, the suite asking for any.
  const active = await readFile(
    path.join(userDataDir, "DevToolsActivePort"),
    "utf-8"
  );
  const [port] = active.split("\n");
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  let found: Page | undefined;

  await expect
    .poll(() => {
      found = browser
        .contexts()
        .flatMap((context) => context.pages())
        .find((page) => page.url().startsWith("meru-app:"));

      return found?.evaluate(() => document.readyState).catch(() => "gone");
    })
    .toBe("complete");

  return {
    page: found as Page,
    close: () => browser.close(),
  };
};

/** Kills the shell's renderer, as a crash does. */
const crashShell = (app: ElectronApplication) =>
  app.evaluate(({ webContents }) => {
    webContents
      .getAllWebContents()
      .find((contents) => contents.getURL().startsWith("meru-app:"))
      ?.forcefullyCrashRenderer();
  });

/** A mark the page keeps only while it is not loaded again. */
const mark = (page: Page) =>
  page.evaluate(() => {
    Reflect.set(window, "meruMark", 42);
  });

/** The mark, or none while the page is loading again. */
const marked = (page: Page) =>
  page
    .evaluate(() => Reflect.get(window, "meruMark") as unknown)
    .catch(() => null);

/** The titles of the notifications the suite's build captured in place of showing. */
const notified = (app: ElectronApplication) =>
  app.evaluate(() =>
    (
      Reflect.get(globalThis, "meruTestNotifications") as { title: string }[]
    ).map(({ title }) => title)
  );

/** Asks a window to close, as its close button does: the main one or the tab's own. */
const closeWindow = (app: ElectronApplication, which: "main" | "own") =>
  app.evaluate(({ BaseWindow, BrowserWindow }, wanted) => {
    setTimeout(() => {
      BaseWindow.getAllWindows()
        .find((window) =>
          wanted === "main"
            ? window instanceof BrowserWindow &&
              window.webContents.getURL().startsWith("meru-app:")
            : !(window instanceof BrowserWindow)
        )
        ?.close();
    }, 0);
  }, which);

const mainWindowVisible = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().some(
      (window) =>
        window.webContents.getURL().startsWith("meru-app:") &&
        window.isVisible()
    )
  );

/** Whether any web contents still shows a page under `url`. */
const pageOpen = (app: ElectronApplication, url: string) =>
  app.evaluate(
    ({ webContents }, wanted) =>
      webContents
        .getAllWebContents()
        .some((contents) => contents.getURL().startsWith(wanted)),
    url
  );

test("Move to New Window puts the selected tab's page in a window of its own as it was, marks its tab and selects the next; the shell's renderer dying, the shell comes back with its sidebar, its titlebar, the window's titlebar and both find bars with their words and counts, the window's taking the keys again, no card left open, the pages not loaded again", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell, calendar } = await launch(
    launchApp,
    userDataDir,
    standIn
  );

  await mark(calendar);

  const loads = standIn.requests().calendar;

  await clickMenuItem(app, "tab.moveToNewWindow");

  await expect.poll(() => ownWindowPage(app)).toBe(calendar.url());
  expect(await marked(calendar)).toBe(42);
  expect(standIn.requests().calendar).toBe(loads);

  const [window] = await readOwnWindows(app);
  const page = window?.views.find((view) => view.name === "");

  expect(window?.visible).toBeTruthy();
  expect(page?.visible).toBeTruthy();
  expect(page?.bounds).toMatchObject({ x: 8, y: 40 });

  // Gone from the main window, whose selection went where closing would send it.
  const { views } = await readViews(app);

  expect(views.some((view) => view.url === calendar.url())).toBeFalsy();
  await expect(tab(shell, DRIVE_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect(tab(shell, CALENDAR_TITLE)).toHaveAccessibleDescription(
    `${CALENDAR_TITLE} · in its own window`
  );
  await expect(tab(shell, CALENDAR_TITLE)).toHaveAttribute(
    "title",
    `${CALENDAR_TITLE} · in its own window`
  );
  await expect.poll(() => storedField(userDataDir, "ownWindow")).toBe(true);

  const titlebar = await findTitlebar(app);
  const header = titlebar.getByRole("banner", { name: "Title bar" });

  await expect(header.getByText(CALENDAR_TITLE)).toBeVisible();
  await expect(header.getByRole("button", { name: /^Reload/u })).toBeEnabled();
  // One profile has no badge.
  await expect(header.getByText("Default")).toHaveCount(0);

  // The shell's renderer dying with the window's find bar holding the keys,
  // the shell comes back in a new one with its sidebar, titlebar and the
  // window's titlebar and bar, which takes the keys again, and the pages, in
  // processes of their own, stay as they were.
  const drive = await findPage(app, standIn.driveUrl);

  await mark(drive);
  await press(app, standIn.calendarUrl, KEYS.find);

  const windowFind = findParts(await findWindowFind(app));

  await expect(windowFind.field).toBeFocused();
  await windowFind.field.pressSequentially(FIND_WORD);
  await expect(windowFind.count).toHaveText(`1/${FIND_MATCHES}`);

  const { calendar: calendarLoads, drive: driveLoads } = standIn.requests();
  const oldOverlay = await findOverlayDocument(app);

  await crashShell(app);

  const first = await reachShell(app, userDataDir);

  await expect(tab(first.page, DRIVE_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect(
    first.page.getByRole("banner", { name: "Title bar" })
  ).toBeVisible();
  await expect(tab(first.page, CALENDAR_TITLE)).toHaveAccessibleDescription(
    `${CALENDAR_TITLE} · in its own window`
  );

  const newTitlebar = await findTitlebar(app);

  await expect(
    newTitlebar
      .getByRole("banner", { name: "Title bar" })
      .getByText(CALENDAR_TITLE)
  ).toBeVisible();
  expect(titlebar.isClosed()).toBeTruthy();
  expect(oldOverlay.isClosed()).toBeTruthy();

  const backDocument = await findWindowFind(app);
  const backHasFocus = await followRealFocus(backDocument);
  const back = findParts(backDocument);

  await expect(back.field).toHaveValue(FIND_WORD);
  await expect(back.count).toHaveText(`1/${FIND_MATCHES}`);
  await expect(back.field).toBeFocused();
  await expect.poll(backHasFocus).toBeTruthy();
  expect(await ownWindowPage(app)).toBe(calendar.url());
  expect(await marked(calendar)).toBe(42);
  expect(await marked(drive)).toBe(42);
  expect(standIn.requests()).toMatchObject({
    calendar: calendarLoads,
    drive: driveLoads,
  });

  // Dying again with the main window's find bar open under New tab's card,
  // the card is gone and stays gone, main knowing it, and the bar, which
  // main keeps, is back with its word and count. A card closed gives the
  // keys to the main window's front page, so Find opens its bar there.
  const firstNewTab = first.page.getByRole("button", { name: "New tab" });
  const firstOverlay = await findOverlayDocument(app);
  const firstFind = findParts(firstOverlay);

  await firstNewTab.click();
  await firstOverlay.keyboard.press("Escape");
  await expect.poll(() => menuEnabled(app, "tab.moveToNewWindow")).toBeTruthy();
  await clickMenuItem(app, "tab.find");
  await firstFind.field.pressSequentially("stand-in");
  await expect(firstFind.count).toHaveText(/^1\/\d+$/u);

  const counted = (await firstFind.count.textContent()) ?? "";

  await firstNewTab.click();
  await expect(
    firstOverlay.getByRole("dialog", { name: "New tab" })
  ).toBeVisible();
  await expect(firstNewTab).toHaveAttribute("aria-pressed", "true");
  await first.close();
  await crashShell(app);

  const second = await reachShell(app, userDataDir);
  const newTab = second.page.getByRole("button", { name: "New tab" });
  const overlay = await findOverlayDocument(app);
  const card = overlay.getByRole("dialog", { name: "New tab" });
  const { field, count } = findParts(overlay);

  await expect(field).toHaveValue("stand-in");
  await expect(count).toHaveText(counted);
  await expect(newTab).toHaveAttribute("aria-pressed", "false");
  await expect(card).toHaveCount(0);
  await newTab.click();
  await expect(card).toBeVisible();
  await overlay.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await expect(count).toHaveText(counted);
  await second.close();
});

test("Cmd or Ctrl+Shift+N in the page moves it; a click on its tab focuses that page and selects nothing; zoomed there it takes Calendar's factor, kept; Cmd or Ctrl+Shift+M there moves it back, selected, at that factor", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell, calendar } = await launch(
    launchApp,
    userDataDir,
    standIn
  );

  await mark(calendar);
  await press(app, standIn.calendarUrl, KEYS.moveToNewWindow);
  await expect.poll(() => ownWindowPage(app)).toBe(calendar.url());

  // The suite's app is never active, so no window of it is the key one, and
  // the page's focus shows in the commands that now act on its window: the
  // moved page has it at once, and keeps it as its tab is clicked.
  await expect
    .poll(() => menuEnabled(app, "tab.moveToMainWindow"))
    .toBeTruthy();
  await tab(shell, CALENDAR_TITLE).click();
  await expect
    .poll(() => menuEnabled(app, "tab.moveToMainWindow"))
    .toBeTruthy();
  expect(await menuEnabled(app, "tab.moveToNewWindow")).toBeFalsy();
  await expect(tab(shell, DRIVE_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );

  // Zoomed in its own window, the page keeps Calendar's factor, which is
  // the profile's, as it comes back.
  await press(app, standIn.calendarUrl, KEYS.zoomIn);
  await expect.poll(() => zoomOf(app, standIn.calendarUrl)).toBe(1.1);
  await expect
    .poll(async () => {
      const { profiles } = await readState<{ profiles: { zoom?: unknown }[] }>(
        userDataDir
      );

      return profiles[0]?.zoom;
    })
    .toStrictEqual({ calendar: 1.1 });

  await press(app, standIn.calendarUrl, KEYS.moveToMainWindow);
  await expect.poll(() => ownWindowCount(app)).toBe(0);
  await expect(tab(shell, CALENDAR_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect
    .poll(async () => {
      const { views } = await readViews(app);

      return views.find((view) => view.url === calendar.url())?.visible;
    })
    .toBeTruthy();
  expect(await marked(calendar)).toBe(42);
  expect(await zoomOf(app, standIn.calendarUrl)).toBe(1.1);
});

test("Find's key in a tab's own window opens its find bar over that page's top right; it counts, steps, zooms the page, and Escape gives the focus back to that page, the main window staying behind", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell, calendar } = await launch(
    launchApp,
    userDataDir,
    standIn
  );
  const calendarHasFocus = await followRealFocus(calendar);
  const shellHasFocus = await followRealFocus(shell);

  await press(app, standIn.calendarUrl, KEYS.moveToNewWindow);
  await expect.poll(() => ownWindowPage(app)).toBe(calendar.url());
  await expect.poll(calendarHasFocus).toBeTruthy();

  await press(app, standIn.calendarUrl, KEYS.find);

  const document = await findWindowFind(app);
  const findHasFocus = await followRealFocus(document);
  const { field, count } = findParts(document);

  await expect(field).toBeFocused();
  await expect.poll(findHasFocus).toBeTruthy();
  await expect
    .poll(async () => {
      const { last, bar: corner, goes } = await ownWindowFindPlace(app);

      return (
        last === true &&
        corner !== undefined &&
        goes !== undefined &&
        Math.abs(corner.right - goes.right) <= 4 &&
        Math.abs(corner.top - goes.top) <= 4
      );
    })
    .toBe(true);
  await expect(count).toHaveText("0/0");
  // The main window's overlay shows no bar of its own.
  expect(await overlayShown(app)).toBeFalsy();

  await field.pressSequentially(FIND_WORD);
  await expect(count).toHaveText(`1/${FIND_MATCHES}`);
  await field.press("Enter");
  await expect(count).toHaveText(`2/${FIND_MATCHES}`);
  await field.press("Shift+Enter");
  await expect(count).toHaveText(`1/${FIND_MATCHES}`);
  await press(app, OWN_WINDOW_FIND_FRAME_PREFIX, KEYS.findNext);
  await expect(count).toHaveText(`2/${FIND_MATCHES}`);

  await press(app, OWN_WINDOW_FIND_FRAME_PREFIX, KEYS.zoomIn);
  await expect.poll(() => zoomOf(app, standIn.calendarUrl)).toBe(1.1);
  await press(app, OWN_WINDOW_FIND_FRAME_PREFIX, KEYS.resetZoom);
  await expect.poll(() => zoomOf(app, standIn.calendarUrl)).toBe(1);
  await expect(field).toBeFocused();

  await press(app, OWN_WINDOW_FIND_FRAME_PREFIX, KEYS.escape);
  await expect.poll(() => ownWindowFindOpen(app)).toBe(false);
  await expect.poll(() => document.isClosed()).toBe(true);
  await expect.poll(calendarHasFocus).toBeTruthy();
  expect(await shellHasFocus()).toBeFalsy();
  expect(await menuEnabled(app, "tab.moveToMainWindow")).toBeTruthy();
  expect(await ownWindowCount(app)).toBe(1);

  // Opened again, the bar keeps its term, as the main window's does.
  await press(app, standIn.calendarUrl, KEYS.find);

  const again = findParts(await findWindowFind(app));

  await expect(again.field).toHaveValue(FIND_WORD);
  await expect(again.field).toBeFocused();
});

/** Tells the tab's own window it came forward, as the system would. */
const ownWindowComesForward = (app: ElectronApplication) =>
  app.evaluate(({ BaseWindow, BrowserWindow }) => {
    BaseWindow.getAllWindows()
      .find((window) => !(window instanceof BrowserWindow))
      ?.emit("focus");
  });

/** Gives the page under `url` focus, as a click in it would. */
const focusPage = (app: ElectronApplication, url: string) =>
  app.evaluate(({ webContents }, wanted) => {
    webContents
      .getAllWebContents()
      .find((contents) => contents.getURL().startsWith(wanted))
      ?.focus();
  }, url);

test("the tab's own window coming forward gives the keys to its find bar while that is open, else to its page", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, calendar } = await launch(launchApp, userDataDir, standIn);
  const calendarHasFocus = await followRealFocus(calendar);

  await press(app, standIn.calendarUrl, KEYS.moveToNewWindow);
  await expect.poll(() => ownWindowPage(app)).toBe(calendar.url());
  // Find goes to the window whose page last gained focus, as a key typed
  // there reaches it only after; one sent into the page before its focus
  // arrives opens the main window's bar.
  await expect.poll(calendarHasFocus).toBeTruthy();
  await press(app, standIn.calendarUrl, KEYS.find);

  const document = await findWindowFind(app);
  const findHasFocus = await followRealFocus(document);

  await expect.poll(findHasFocus).toBeTruthy();

  // A click on the page, then the window left and come back to.
  await focusPage(app, standIn.calendarUrl);
  await expect.poll(calendarHasFocus).toBeTruthy();
  await ownWindowComesForward(app);
  await expect.poll(findHasFocus).toBeTruthy();
  expect(await calendarHasFocus()).toBeFalsy();

  await press(app, OWN_WINDOW_FIND_FRAME_PREFIX, KEYS.escape);
  await expect.poll(() => ownWindowFindOpen(app)).toBe(false);
  await expect.poll(calendarHasFocus).toBeTruthy();
  await ownWindowComesForward(app);
  await expect.poll(calendarHasFocus).toBeTruthy();
});

test("closing the window by its control or putting its profile to sleep with its find bar open closes the bar's document with it, the shell erring nowhere", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "gmail",
      },
      {
        id: "q",
        name: "Work",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          {
            id: "c",
            app: "calendar",
            url: standIn.calendarUrl,
            title: "",
            ownWindow: true,
          },
          {
            id: "d",
            app: "drive",
            url: standIn.driveUrl,
            title: "",
            ownWindow: true,
          },
        ],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "q",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const errors: string[] = [];

  shell.on("pageerror", (error) => errors.push(error.message));
  await expect.poll(() => ownWindowCount(app)).toBe(2);

  /** Opens the find bar in the first own window, its tab clicked first. */
  const openFind = async () => {
    await shell
      .getByRole("tablist", { name: "Tabs" })
      .getByRole("tab", { name: CALENDAR_TITLE, exact: true })
      .click();
    await press(app, standIn.calendarUrl, KEYS.find);

    const document = await findWindowFind(app);

    document.on("pageerror", (error) => errors.push(error.message));
    await expect(findParts(document).field).toBeFocused();

    return document;
  };

  const first = await openFind();

  // Calendar's window, as its close button asks it, Drive's staying.
  await app.evaluate(({ BaseWindow, BrowserWindow }, prefix) => {
    setTimeout(() => {
      BaseWindow.getAllWindows()
        .find(
          (window) =>
            !(window instanceof BrowserWindow) &&
            window.contentView.children.some((view) =>
              (
                view as Electron.WebContentsView
              ).webContents.mainFrame.name.startsWith(prefix)
            )
        )
        ?.close();
    }, 0);
  }, OWN_WINDOW_FIND_FRAME_PREFIX);
  await expect.poll(() => ownWindowCount(app)).toBe(1);
  await expect.poll(() => first.isClosed()).toBe(true);
  await expect(
    shell
      .getByRole("tablist", { name: "Tabs" })
      .getByRole("tab", { name: CALENDAR_TITLE, exact: true })
  ).toHaveCount(0);

  // Drive's window, its bar open, goes as its profile sleeps.
  await shell
    .getByRole("tablist", { name: "Tabs" })
    .getByRole("tab", { name: DRIVE_TITLE, exact: true })
    .click();
  await press(app, standIn.driveUrl, KEYS.find);

  const second = await findWindowFind(app);

  second.on("pageerror", (error) => errors.push(error.message));
  await expect(findParts(second).field).toBeFocused();

  // Focus back in the main window, where Sleep Profile is offered.
  await shell
    .getByRole("tablist", { name: "Tabs" })
    .getByRole("tab")
    .first()
    .click();
  await clickMenuItem(app, "profile.sleep");
  await expect.poll(() => ownWindowCount(app)).toBe(0);
  await expect.poll(() => second.isClosed()).toBe(true);
  await expect
    .poll(() =>
      app.evaluate(
        ({ webContents }, prefix) =>
          webContents
            .getAllWebContents()
            .some((contents) => contents.mainFrame.name.startsWith(prefix)),
        OWN_WINDOW_FIND_FRAME_PREFIX
      )
    )
    .toBe(false);
  expect(errors).toStrictEqual([]);
});

const cycle = async (open: () => Promise<void>, close: () => Promise<void>) => {
  await open();
  await close();
};

/**
 * How many documents the shell's renderer holds once its garbage is
 * collected, its own and every one it opened that is still referenced.
 */
const shellDocuments = async (shell: Page) => {
  const cdp = await shell.context().newCDPSession(shell);

  await cdp.send("HeapProfiler.collectGarbage");

  const { documents } = await cdp.send("Memory.getDOMCounters");

  await cdp.detach();

  return documents;
};

test("the shell's renderer lets go of the documents of find bars, Downloads cards and titlebars closed, over thirty rounds of each", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  test.setTimeout(180_000);

  const { app, shell, calendar } = await launch(
    launchApp,
    userDataDir,
    standIn
  );

  await press(app, standIn.calendarUrl, KEYS.moveToNewWindow);
  await expect.poll(() => ownWindowPage(app)).toBe(calendar.url());

  const findOpen = async () => {
    await press(app, standIn.calendarUrl, KEYS.find);
    // Its keys are heard once the shell has drawn it.
    await expect(findParts(await findWindowFind(app)).field).toBeFocused();
  };
  const findClose = async () => {
    await press(app, OWN_WINDOW_FIND_FRAME_PREFIX, KEYS.escape);
    await expect.poll(() => ownWindowFindOpen(app)).toBe(false);
  };

  // Once first, so what opening one leaves for good is in the count.
  await cycle(findOpen, findClose);

  const beforeFind = await shellDocuments(shell);

  for (let round = 0; round < 30; round += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one round after another
    await cycle(findOpen, findClose);
  }

  const afterFind = await shellDocuments(shell);

  const titlebar = await findTitlebar(app);
  const downloads = titlebar.getByRole("button", {
    name: "Downloads",
    exact: true,
  });
  const cardOpen = async () => {
    await downloads.click();
    await findWindowCard(app);
  };
  const cardClose = async () => {
    await downloads.click();
    await expect.poll(() => ownWindowCardOpen(app)).toBe(false);
  };

  await cycle(cardOpen, cardClose);

  const beforeCard = await shellDocuments(shell);

  for (let round = 0; round < 30; round += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one round after another
    await cycle(cardOpen, cardClose);
  }

  const afterCard = await shellDocuments(shell);

  const windowOpen = async () => {
    await press(app, standIn.calendarUrl, KEYS.moveToNewWindow);
    await expect.poll(() => ownWindowCount(app)).toBe(1);
    // Playwright holds a page the shell opens, and the shell's renderer
    // with it, until it has attached; a titlebar closed before then holds
    // the shell for good. Found, it has been let go.
    await findTitlebar(app);
  };
  const windowClose = async () => {
    await press(app, standIn.calendarUrl, KEYS.moveToMainWindow);
    await expect.poll(() => ownWindowCount(app)).toBe(0);
  };

  await windowClose();

  const beforeWindows = await shellDocuments(shell);

  for (let round = 0; round < 30; round += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one round after another
    await cycle(windowOpen, windowClose);
  }

  const afterWindows = await shellDocuments(shell);

  console.log(
    `shell documents: find ${beforeFind} -> ${afterFind}, card ${beforeCard} -> ${afterCard}, windows ${beforeWindows} -> ${afterWindows}`
  );
  expect([afterFind, afterCard, afterWindows]).toStrictEqual([
    beforeFind,
    beforeCard,
    beforeWindows,
  ]);
});

test("a shell that lags behind main opens no titlebar for a window already gone, and goes on answering", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell } = await launch(launchApp, userDataDir, standIn);

  await app.evaluate(({ app: electronApp }) => {
    const made: string[] = [];

    Object.assign(globalThis, { madeDocuments: made });
    electronApp.on("web-contents-created", (_event, contents) => {
      made.push(contents.mainFrame.name);
    });
  });

  const titlebarsMade = async () => {
    const made = await app.evaluate(
      () => (globalThis as unknown as { madeDocuments: string[] }).madeDocuments
    );

    return made.filter((name) => name.startsWith(OWN_WINDOW_FRAME_PREFIX))
      .length;
  };

  // Busy for three seconds, so the shell hears of the window only once
  // main has opened and closed it, and asks for its titlebar then.
  await shell.evaluate(() => {
    setTimeout(() => {
      const end = Date.now() + 3000;

      while (Date.now() < end) {
        // Holds the shell's thread.
      }
    }, 0);
  });
  await press(app, standIn.calendarUrl, KEYS.moveToNewWindow);
  await expect.poll(() => ownWindowCount(app)).toBe(1);
  await press(app, standIn.calendarUrl, KEYS.moveToMainWindow);
  await expect.poll(() => ownWindowCount(app)).toBe(0);

  // Answering at all says the shell is past its busy spell; answering
  // again half a second on, past the effects that ask for the titlebar.
  await expect
    .poll(() => shell.evaluate(() => 1 + 1), { timeout: 10_000 })
    .toBe(2);
  await delay(500);
  await expect
    .poll(() => shell.evaluate(() => 1 + 1), { timeout: 10_000 })
    .toBe(2);
  expect(await titlebarsMade()).toBe(0);

  // A window still open gets its titlebar, as ever.
  await press(app, standIn.calendarUrl, KEYS.moveToNewWindow);
  await findTitlebar(app);
  expect(await titlebarsMade()).toBe(1);
});

test("moving a tab back to the main window with its find bar open closes the bar with its document; the main window opens none", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell, calendar } = await launch(
    launchApp,
    userDataDir,
    standIn
  );

  await press(app, standIn.calendarUrl, KEYS.moveToNewWindow);
  await expect.poll(() => ownWindowPage(app)).toBe(calendar.url());
  await press(app, standIn.calendarUrl, KEYS.find);

  const { field, count } = findParts(await findWindowFind(app));

  await field.pressSequentially(FIND_WORD);
  await expect(count).toHaveText(`1/${FIND_MATCHES}`);

  await press(app, OWN_WINDOW_FIND_FRAME_PREFIX, KEYS.moveToMainWindow);
  await expect.poll(() => ownWindowCount(app)).toBe(0);
  await expect(tab(shell, CALENDAR_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );
  expect(await overlayShown(app)).toBeFalsy();
  expect(
    await app.evaluate(
      ({ webContents }, prefix) =>
        webContents
          .getAllWebContents()
          .some((contents) => contents.mainFrame.name.startsWith(prefix)),
      OWN_WINDOW_FIND_FRAME_PREFIX
    )
  ).toBeFalsy();
});

test("closing the window by its control closes its tab, as Close Tab does, the main window's selection kept", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell } = await launch(launchApp, userDataDir, standIn);

  await clickMenuItem(app, "tab.moveToNewWindow");
  await expect.poll(() => ownWindowPage(app)).toBe(standIn.calendarUrl);
  // Closed before Playwright has let its titlebar go, it would hold the shell.
  await findTitlebar(app);
  await closeWindow(app, "own");

  await expect.poll(() => ownWindowCount(app)).toBe(0);
  await expect(tab(shell, CALENDAR_TITLE)).toHaveCount(0);
  await expect(tab(shell, DRIVE_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect.poll(() => storedTab(userDataDir, "c")).toBeUndefined();
  await expect.poll(() => pageOpen(app, standIn.calendarUrl)).toBeFalsy();
});

test("Back and Reload in the window's titlebar act on its page, and it has none of the main window's Google app buttons", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn, { titlebarApps: ["drive"] });
  await writeSettings(userDataDir, { titlebarAppsPlacement: "titlebar" });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const calendar = await findPage(app, standIn.calendarUrl);

  await clickMenuItem(app, "tab.moveToNewWindow");
  await expect.poll(() => ownWindowPage(app)).toBe(calendar.url());

  const first = calendar.url();

  await calendar.evaluate(() => {
    history.pushState(null, "", "/moved");
  });

  const titlebar = await findTitlebar(app);
  const header = titlebar.getByRole("banner", { name: "Title bar" });

  await expect(
    shell
      .getByRole("banner", { name: "Title bar" })
      .getByRole("button", { name: "Drive", exact: true })
  ).toBeVisible();
  await expect(header.getByRole("button", { name: "Drive" })).toHaveCount(0);
  const back = header.getByRole("button", { name: /^Back/u });

  await expect(back).toBeEnabled();
  await back.click();
  await expect.poll(() => calendar.url()).toBe(first);

  await mark(calendar);

  const loads = standIn.requests().calendar;

  await header.getByRole("button", { name: /^Reload/u }).click();
  await expect.poll(() => standIn.requests().calendar).toBe(loads + 1);
  await expect.poll(() => marked(calendar)).toBeUndefined();
});

test("a restart opens the window again where it was, without taking the foreground", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, calendar } = await launch(launchApp, userDataDir, standIn);
  const bounds = { x: 120, y: 140, width: 820, height: 560 };

  await clickMenuItem(app, "tab.moveToNewWindow");
  await expect.poll(() => ownWindowPage(app)).toBe(calendar.url());
  await app.evaluate(({ BaseWindow, BrowserWindow }, next) => {
    BaseWindow.getAllWindows()
      .find((window) => !(window instanceof BrowserWindow))
      ?.setBounds(next);
  }, bounds);
  await expect
    .poll(() => storedField(userDataDir, "windowBounds"))
    .toMatchObject({ width: bounds.width, height: bounds.height });

  const stored = await storedField(userDataDir, "windowBounds");

  await app.close();

  const again = await launchApp();

  await findPage(again, standIn.calendarUrl);
  await expect.poll(() => firstWindowBounds(again)).toStrictEqual(stored);
  expect(await ownWindowPage(again)).toBe(standIn.calendarUrl);
  await findTitlebar(again);
});

test("Gmail, unpinned, moves to its own window and goes on counting and notifying its mail and opening and closing its pop-outs", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(
    userDataDir,
    standIn,
    { selectedTabId: "gmail" },
    { pinned: false }
  );
  standIn.setFeed(ANY_SESSION, listing("1"));

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const gmail = await findPage(app, standIn.url);

  await expect.poll(() => readUnreadTotal(app)).toBe(1);
  await clickMenuItem(app, "tab.moveToNewWindow");
  await expect.poll(() => ownWindowPage(app)).toBe(gmail.url());
  await expect
    .poll(() => storedField(userDataDir, "ownWindow", "gmail"))
    .toBe(true);
  await expect(
    shell.getByRole("tab", { name: STAND_IN_TITLE, exact: true })
  ).toHaveAttribute("title", `${STAND_IN_TITLE} · in its own window`);

  standIn.setFeed(ANY_SESSION, {
    unreadCount: 2,
    mail: [message("2"), message("1")],
  });
  await pollAll(app);
  await expect.poll(() => readUnreadTotal(app)).toBe(2);
  await expect.poll(() => notified(app)).toContain("Sender 2");

  // New tab's card takes the focus into the main window; then the
  // notification's click opens the message in Gmail's own window and gives
  // that window the focus, the main window keeping its tab.
  await clickMenuItem(app, "app.open");
  await expect.poll(() => menuEnabled(app, "tab.moveToMainWindow")).toBeFalsy();
  await app.evaluate((_electron, title) => {
    (
      Reflect.get(globalThis, "meruTestNotifications") as {
        title: string;
        click: () => void;
      }[]
    )
      .find((notification) => notification.title === title)
      ?.click();
  }, "Sender 2");
  await expect.poll(() => gmail.url()).toBe(messageLink(standIn.url, "2"));
  await expect
    .poll(() => menuEnabled(app, "tab.moveToMainWindow"))
    .toBeTruthy();
  expect(await ownWindowPage(app)).toBe(gmail.url());
  await expect(tab(shell, CALENDAR_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect
    .poll(async () => {
      const { profiles } = await readState<{
        profiles: { selectedTabId: string }[];
      }>(userDataDir);

      return profiles[0]?.selectedTabId;
    })
    .toBe("c");

  const popoutUrl = `${standIn.url}${POPOUT_PATH.slice(1)}`;

  await gmail.getByRole("button", { name: "Pop out compose" }).click();

  const popout = await findPage(app, popoutUrl);

  await expect(
    popout.getByRole("heading", { name: POPOUT_TITLE })
  ).toBeVisible();
  // The click closes its own page, which Playwright can report as a failed click.
  await popout
    .getByRole("button", { name: "Send" })
    .click()
    .catch(() => null);
  await expect.poll(() => popout.isClosed()).toBeTruthy();
  expect(await ownWindowPage(app)).toBe(gmail.url());
});

test("with the tray off on Windows and Linux, closing the main window quits Meru, the tab staying in its own window for the next launch", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  test.skip(isMacOS, "On macOS closing the main window hides it");
  await writeSettings(userDataDir, { tray: false });

  const { app, calendar } = await launch(launchApp, userDataDir, standIn);
  const closed = app.waitForEvent("close");

  await clickMenuItem(app, "tab.moveToNewWindow");
  await expect.poll(() => ownWindowPage(app)).toBe(calendar.url());
  await expect.poll(() => storedField(userDataDir, "ownWindow")).toBe(true);
  await closeWindow(app, "main");
  await closed;

  expect(await storedField(userDataDir, "ownWindow")).toBe(true);
});

test("on macOS closing the main window hides it, the tab's own window still closes by its control, closing its tab, and Move to Main Window shows the main window again", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  test.skip(!isMacOS, "Elsewhere closing the main window can quit");

  const { app, calendar } = await launch(launchApp, userDataDir, standIn);

  await clickMenuItem(app, "tab.moveToNewWindow");
  await expect.poll(() => ownWindowPage(app)).toBe(calendar.url());
  // Each titlebar found before its window closes, as in the windows loop.
  await findTitlebar(app);
  await closeWindow(app, "main");
  await expect.poll(() => mainWindowVisible(app)).toBeFalsy();

  await closeWindow(app, "own");
  await expect.poll(() => ownWindowCount(app)).toBe(0);
  await expect.poll(() => storedTab(userDataDir, "c")).toBeUndefined();
  expect(await mainWindowVisible(app)).toBeFalsy();

  // Calendar closed with its window, so Drive, selected, is the one to move.
  await clickMenuItem(app, "tab.moveToNewWindow");
  await expect.poll(() => ownWindowPage(app)).toBe(standIn.driveUrl);
  await findTitlebar(app);
  await clickMenuItem(app, "tab.moveToMainWindow");
  await expect.poll(() => mainWindowVisible(app)).toBeTruthy();
  await expect.poll(() => ownWindowCount(app)).toBe(0);
});

test("a tab closed with its own window reopens in the main window, and Reopen's key in an own window reopens there too, showing the main window", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell } = await launch(launchApp, userDataDir, standIn);

  await clickMenuItem(app, "tab.moveToNewWindow");
  await expect.poll(() => ownWindowPage(app)).toBe(standIn.calendarUrl);
  await findTitlebar(app);
  // macOS's Command+W is the Close role, which calls this close().
  await closeWindow(app, "own");
  await expect.poll(() => ownWindowCount(app)).toBe(0);
  await expect(tab(shell, CALENDAR_TITLE)).toHaveCount(0);

  await clickMenuItem(app, "tab.reopen");
  await expect(tab(shell, CALENDAR_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );
  expect(await ownWindowCount(app)).toBe(0);
  await expect
    .poll(async () => {
      const { profiles } = await readState<{
        profiles: { tabs: (StoredTab & { app: string })[] }[];
      }>(userDataDir);

      return profiles[0]?.tabs.map(({ app: id, ownWindow }) => ({
        id,
        ownWindow,
      }));
    })
    .toStrictEqual([
      { id: "gmail", ownWindow: undefined },
      { id: "calendar", ownWindow: undefined },
      { id: "drive", ownWindow: undefined },
    ]);

  await clickMenuItem(app, "tab.moveToNewWindow");
  await expect.poll(() => ownWindowPage(app)).toBe(standIn.calendarUrl);
  await findTitlebar(app);
  await tab(shell, DRIVE_TITLE).press("Delete");
  await expect(tab(shell, DRIVE_TITLE)).toHaveCount(0);
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((window) => window.webContents.getURL().startsWith("meru-app:"))
      ?.hide();
  });
  await expect.poll(() => mainWindowVisible(app)).toBeFalsy();

  await press(app, standIn.calendarUrl, KEYS.reopenClosedTab);
  await expect.poll(() => mainWindowVisible(app)).toBeTruthy();
  await expect(tab(shell, DRIVE_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );
  expect(await ownWindowPage(app)).toBe(standIn.calendarUrl);
});

test("a page that crashed in its own window says so there, and reloads on the control", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, calendar } = await launch(launchApp, userDataDir, standIn);

  await clickMenuItem(app, "tab.moveToNewWindow");
  await expect.poll(() => ownWindowPage(app)).toBe(calendar.url());

  const titlebar = await findTitlebar(app);
  const loads = standIn.requests().calendar;

  await app.evaluate(({ webContents }, url) => {
    webContents
      .getAllWebContents()
      .find((contents) => contents.getURL().startsWith(url))
      ?.forcefullyCrashRenderer();
  }, standIn.calendarUrl);

  const heading = titlebar.getByRole("heading", {
    name: "Calendar stopped working",
  });

  await expect(heading).toBeVisible();
  // The panel's, not the titlebar's.
  await titlebar
    .getByRole("region", { name: "Calendar stopped working" })
    .getByRole("button", { name: "Reload" })
    .click();
  await expect(heading).toBeHidden();
  await expect.poll(() => standIn.requests().calendar).toBe(loads + 1);
  expect(await ownWindowCount(app)).toBe(1);
});

test("removing a profile closes its tabs' own windows with their pages", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "gmail",
      },
      {
        id: "q",
        name: "Work",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          {
            id: "c",
            app: "calendar",
            url: standIn.calendarUrl,
            title: "",
            ownWindow: true,
          },
        ],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "q",
  });

  const app = await launchApp();

  await findPage(app, standIn.calendarUrl);
  await expect.poll(() => ownWindowPage(app)).toBe(standIn.calendarUrl);

  await confirmRemovals(app);
  await removeProfileInSettings(await openSettings(app), "Work");

  await expect.poll(() => ownWindowCount(app)).toBe(0);
  await expect.poll(() => pageOpen(app, standIn.calendarUrl)).toBeFalsy();

  const { profiles } = await readState<{ profiles: { id: string }[] }>(
    userDataDir
  );

  expect(profiles.map((profile) => profile.id)).toStrictEqual(["p"]);
});

test("a links tab in a window of its own takes the link there, the main window's selection unchanged", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const week = `${standIn.calendarUrl}${NEXT_WEEK_PATH.slice(1)}`;

  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          {
            id: "c",
            app: "calendar",
            url: week,
            title: "",
            ownWindow: true,
            opensLinks: true,
          },
          { id: "d", app: "drive", url: standIn.driveUrl, title: "" },
        ],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);

  await findTitlebar(app);
  await expect.poll(() => ownWindowPage(app)).toBe(week);

  await gmail.getByRole("link", { name: "Open Calendar" }).click();

  await expect.poll(() => ownWindowPage(app)).toBe(standIn.calendarUrl);
  expect(await ownWindowCount(app)).toBe(1);

  const { views } = await readViews(app);

  expect(
    views.filter(({ visible }) => visible).map(({ url }) => url)
  ).toStrictEqual([standIn.url]);

  const { profiles } = await readState<{
    profiles: { selectedTabId: string }[];
  }>(userDataDir);

  expect(profiles.map(({ selectedTabId }) => selectedTabId)).toStrictEqual([
    "gmail",
  ]);
});

/** The titlebar document of the window of the tab `tabId` of profile `p`, once Playwright has it. */
const titlebarOf = async (app: ElectronApplication, tabId: string) => {
  const name = ownWindowFrameName({ profileId: "p", tabId });
  let found: Page | undefined;

  await expect
    .poll(async () => {
      const blank = app
        .windows()
        .filter((page) => !page.isClosed() && page.url() === "about:blank");
      const names = await Promise.all(
        blank.map((page) => page.evaluate(() => window.name).catch(() => ""))
      );

      found = blank[names.indexOf(name)];

      return found !== undefined;
    })
    .toBe(true);

  return found as Page;
};

/** The URLs of the pages in the own windows open now, in no order. */
const ownWindowPages = async (app: ElectronApplication) => {
  const windows = await readOwnWindows(app);

  return windows
    .flatMap(({ views }) => views.filter((view) => view.name === ""))
    .map(({ url }) => url)
    .toSorted();
};

const selectedTabId = async (userDataDir: string) => {
  const { profiles } = await readState<{
    profiles: { selectedTabId: string }[];
  }>(userDataDir);

  return profiles[0]?.selectedTabId;
};

const pinnedInOwnWindow = async (userDataDir: string, tabId: string) => {
  const stored = await storedTab(userDataDir, tabId);

  return stored && [stored.pinned, stored.ownWindow];
};

test("a pinned tab kept in its own window opens there at launch with Open at Launch, sleeps pinned and listed as the window closes, and opens there again from its tile or its pinned shortcut, the main window's selection unchanged", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          {
            id: "gmail",
            app: "gmail",
            url: standIn.url,
            title: "",
            pinned: true,
            openAtLaunch: true,
          },
          {
            id: "c",
            app: "calendar",
            url: standIn.calendarUrl,
            title: CALENDAR_TITLE,
            pinned: true,
            openAtLaunch: true,
            ownWindow: true,
          },
          {
            id: "d",
            app: "drive",
            url: standIn.driveUrl,
            title: DRIVE_TITLE,
            pinned: true,
            ownWindow: true,
          },
        ],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "p",
  });
  // Show windows in the sidebar off still lists every pinned tab.
  await writeSettings(userDataDir, { showWindowsInSidebar: false });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const calendarTile = tab(shell, CALENDAR_TITLE);
  const driveTile = tab(shell, DRIVE_TITLE);

  await titlebarOf(app, "c");
  await expect
    .poll(() => ownWindowPages(app))
    .toStrictEqual([standIn.calendarUrl]);
  await expect(calendarTile).toHaveAttribute(
    "title",
    `${CALENDAR_TITLE} · in its own window`
  );
  await expect(driveTile).toHaveAttribute("title", `${DRIVE_TITLE} · asleep`);

  await closeWindow(app, "own");
  await expect.poll(() => ownWindowCount(app)).toBe(0);
  await expect(calendarTile).toHaveAttribute(
    "title",
    `${CALENDAR_TITLE} · asleep`
  );
  await expect.poll(() => pageOpen(app, standIn.calendarUrl)).toBeFalsy();
  expect(await pinnedInOwnWindow(userDataDir, "c")).toStrictEqual([true, true]);
  expect(await selectedTabId(userDataDir)).toBe("gmail");

  await calendarTile.click();
  await titlebarOf(app, "c");
  await expect
    .poll(() => ownWindowPages(app))
    .toStrictEqual([standIn.calendarUrl]);
  await expect(calendarTile).toHaveAttribute(
    "title",
    `${CALENDAR_TITLE} · in its own window`
  );

  // Gmail, Calendar and Drive are the pinned tabs 1, 2 and 3.
  await clickMenuItem(app, "tab.pinned.3");
  await titlebarOf(app, "d");
  await expect
    .poll(() => ownWindowPages(app))
    .toStrictEqual([standIn.calendarUrl, standIn.driveUrl].toSorted());
  expect(await selectedTabId(userDataDir)).toBe("gmail");
  await expect(
    shell.getByRole("tab", { name: STAND_IN_TITLE, exact: true })
  ).toHaveAttribute("aria-selected", "true");
  await app.close();

  const again = await launchApp();

  await titlebarOf(again, "c");
  await expect
    .poll(() => ownWindowPages(again))
    .toStrictEqual([standIn.calendarUrl]);
  expect(await pageOpen(again, standIn.driveUrl)).toBeFalsy();
});

test("Gmail, pinned, moves to its own window from its menu, its tile marked; closed, it sleeps there and a notification's click wakes it there; Move to Main Window puts it back in the pinned area, selected, unmarked", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn, { selectedTabId: "c" });
  standIn.setFeed(ANY_SESSION, listing("1"));

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const gmail = await findPage(app, standIn.url);
  const gmailTile = shell.getByRole("tab", {
    name: STAND_IN_TITLE,
    exact: true,
  });

  await expect.poll(() => readUnreadTotal(app)).toBe(1);

  const menu = await openContextMenu(app, () =>
    gmailTile.click({ button: "right" })
  );

  expect(
    menu.items.filter((item) =>
      shownLabel(item)?.startsWith("Move to New Window")
    )
  ).toHaveLength(1);
  await chooseContextMenuItem(app, "Move to New Window");
  await titlebarOf(app, "gmail");
  await expect.poll(() => ownWindowPages(app)).toStrictEqual([gmail.url()]);
  await expect(gmailTile).toHaveAttribute(
    "title",
    `${STAND_IN_TITLE} · in its own window`
  );
  expect(await pinnedInOwnWindow(userDataDir, "gmail")).toStrictEqual([
    true,
    true,
  ]);

  await closeWindow(app, "own");
  await expect.poll(() => ownWindowCount(app)).toBe(0);
  await expect(gmailTile).toHaveAttribute(
    "title",
    `${STAND_IN_TITLE} · asleep`
  );

  standIn.setFeed(ANY_SESSION, {
    unreadCount: 2,
    mail: [message("2"), message("1")],
  });
  await pollAll(app);
  await expect.poll(() => notified(app)).toContain("Sender 2");
  await app.evaluate((_electron, title) => {
    (
      Reflect.get(globalThis, "meruTestNotifications") as {
        title: string;
        click: () => void;
      }[]
    )
      .find((notification) => notification.title === title)
      ?.click();
  }, "Sender 2");

  await titlebarOf(app, "gmail");
  const woken = await findPage(app, messageLink(standIn.url, "2"));

  await expect.poll(() => ownWindowPages(app)).toStrictEqual([woken.url()]);
  expect(await selectedTabId(userDataDir)).toBe("c");

  await clickMenuItem(app, "tab.moveToMainWindow", standIn.url);
  await expect.poll(() => ownWindowCount(app)).toBe(0);
  await expect(gmailTile).toHaveAttribute("aria-selected", "true");
  await expect(gmailTile).not.toHaveAttribute("title", /in its own window/u);
  await expect
    .poll(() => pinnedInOwnWindow(userDataDir, "gmail"))
    .toStrictEqual([true, undefined]);
});
