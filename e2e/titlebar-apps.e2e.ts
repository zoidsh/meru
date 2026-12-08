// The Google app buttons in the main window's title bar: where and in which
// order they show, how each click or key on one opens its app, and the one
// button's chosen-apps launcher.
import type { ElectronApplication, Locator, Page } from "@playwright/test";
import { delay } from "es-toolkit";

import { OWN_WINDOW_FRAME_PREFIX } from "#core/own-window.ts";
import { REPEAT_OPEN_MS } from "#core/titlebar-apps.ts";

import {
  clickMenuItem,
  expect,
  findOverlayDocument,
  findPage,
  readState,
  test,
  writeSettings,
  writeState,
} from "./lib/app.ts";
import { findTitlebar, readOwnWindows } from "./lib/own-window.ts";
import {
  openProfiles,
  openSection,
  openSettings,
  profileRow,
} from "./lib/settings.ts";
import type { StandIn } from "./lib/stand-in.ts";

const isMacOS = process.platform === "darwin";

const titlebar = (shell: Page) =>
  shell.getByRole("banner", { name: "Title bar" });

const button = (shell: Page, name: string) =>
  titlebar(shell).getByRole("button", { name, exact: true });

const gmailTab = (standIn: StandIn, id = "gmail") => ({
  id,
  app: "gmail",
  url: standIn.url,
  title: "",
});

/** An element's left and right edges, to the pixel. */
const span = async (locator: Locator) => {
  const box = await locator.boundingBox();

  return box
    ? { left: Math.round(box.x), right: Math.round(box.x + box.width) }
    : { left: Number.NaN, right: Number.NaN };
};

interface StoredTabs {
  profiles: { tabs: { id: string; app: string }[]; selectedTabId: string }[];
}

/** The first profile's tabs' apps in order, and the selected tab's place. */
const readTabs = async (userDataDir: string) => {
  const {
    profiles: [profile],
  } = await readState<StoredTabs>(userDataDir);
  const tabs = profile?.tabs ?? [];

  return {
    apps: tabs.map((tab) => tab.app),
    selected: tabs.findIndex((tab) => tab.id === profile?.selectedTabId),
  };
};

const tabApps = async (userDataDir: string) => {
  const { apps } = await readTabs(userDataDir);

  return apps;
};

const ownWindowCount = async (app: ElectronApplication) => {
  const windows = await readOwnWindows(app);

  return windows.length;
};

/** How many of the tabs' own windows have their title bar's document. */
const ownTitlebars = async (app: ElectronApplication) => {
  const names = await Promise.all(
    app
      .windows()
      .filter((page) => !page.isClosed())
      .map((page) => page.evaluate(() => window.name).catch(() => ""))
  );

  return names.filter((name) => name.startsWith(OWN_WINDOW_FRAME_PREFIX))
    .length;
};

test("Expanded draws a button per shown app after New tab, in the list's order and 4px apart, Gmail, ids it does not know and repeats left out; a profile with none adds no width, selecting either shows its own at once, and a restart keeps them", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "home",
        name: "Home",
        tabs: [gmailTab(standIn)],
        selectedTabId: "gmail",
        titlebarApps: ["gmail", "drive", "chat", "calendar", "drive", 7],
      },
      {
        id: "work",
        name: "Work",
        tabs: [gmailTab(standIn)],
        selectedTabId: "gmail",
        titlebarApps: [],
      },
    ],
    selectedProfileId: "home",
  });
  await writeSettings(userDataDir, { titlebarAppsDisplay: "expanded" });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const group = async () => {
    const first = await span(button(shell, "New tab"));
    const last = await span(button(shell, "Do Not Disturb"));

    return last.right - first.left;
  };

  await findPage(app, standIn.url);
  await expect(button(shell, "Drive")).toBeVisible();
  await expect(button(shell, "Gmail")).toHaveCount(0);

  const order = await Promise.all(
    ["New tab", "Drive", "Calendar", "Unified inbox"].map((name) =>
      span(button(shell, name))
    )
  );

  expect(
    order.slice(1).map((each, index) => each.left - (order[index]?.right ?? 0))
  ).toStrictEqual([4, 4, 4]);

  const withApps = await group();

  await titlebar(shell)
    .getByRole("group", { name: "Profiles" })
    .getByRole("button", { name: /^Work/u })
    .click();
  await expect(button(shell, "Drive")).toHaveCount(0);
  await expect(button(shell, "Calendar")).toHaveCount(0);
  await expect.poll(group).toBe(withApps - 2 * 32);

  await titlebar(shell)
    .getByRole("group", { name: "Profiles" })
    .getByRole("button", { name: /^Home/u })
    .click();
  await expect(button(shell, "Calendar")).toBeVisible();

  await app.close();

  const again = await launchApp();
  const shellAgain = await findPage(again, "meru-app:");

  await expect(button(shellAgain, "Drive")).toBeVisible();
  await expect(button(shellAgain, "Calendar")).toBeVisible();
});

test("Placement Title bar keeps the buttons in the title bar with the sidebar hidden, narrow and wide; Settings' Placement, an added and a removed app show at once", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const calendar = (id: string) => ({
    id,
    app: "calendar",
    url: standIn.calendarUrl,
    title: id,
  });
  const withDrive = { titlebarApps: ["drive"] };

  await writeState(userDataDir, {
    profiles: [
      { id: "one", name: "One", tabs: [gmailTab(standIn)], ...withDrive },
      {
        id: "two",
        name: "Two",
        tabs: [gmailTab(standIn), calendar("c1")],
        ...withDrive,
      },
      {
        id: "three",
        name: "Three",
        tabs: [gmailTab(standIn), calendar("c1"), calendar("c2")],
        ...withDrive,
      },
    ],
    selectedProfileId: "one",
  });
  await writeSettings(userDataDir, { titlebarAppsPlacement: "titlebar" });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const profile = (name: string) =>
    titlebar(shell)
      .getByRole("group", { name: "Profiles" })
      .getByRole("button", { name: new RegExp(`^${name}`, "u") });
  const tabList = shell.getByRole("tablist", { name: "Tabs" });

  await findPage(app, standIn.url);

  for (const [name, sidebarShown] of [
    ["One", false],
    ["Two", true],
    ["Three", true],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one profile after another
    await profile(name).click();
    // oxlint-disable-next-line no-await-in-loop -- one profile after another
    await expect(tabList).toHaveCount(sidebarShown ? 1 : 0);
    // oxlint-disable-next-line no-await-in-loop -- one profile after another
    await expect(button(shell, "Drive")).toBeVisible();
  }

  const settings = await openSettings(app);

  await openSection(settings, "Appearance");
  await settings.getByRole("combobox", { name: "Placement" }).click();
  await settings.getByRole("option", { name: "Auto" }).click();
  // Auto, with the sidebar showing, leaves the title bar.
  await expect(button(shell, "Drive")).toHaveCount(0);
  await profile("One").click();
  await expect(button(shell, "Drive")).toBeVisible();

  await openProfiles(settings);
  await profileRow(settings, "One").click();

  const card = settings.getByRole("group", {
    name: "Google app buttons",
    exact: true,
  });

  await card.getByRole("button", { name: "Add Calendar", exact: true }).click();
  await expect(button(shell, "Calendar")).toBeVisible();
  await card.getByRole("button", { name: "Remove Drive", exact: true }).click();
  await expect(button(shell, "Drive")).toHaveCount(0);
  await expect(button(shell, "Calendar")).toBeVisible();
});

/** Gmail, selected, and Calendar, with Calendar and Drive as buttons. */
const seedClicks = async (userDataDir: string, standIn: StandIn) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          gmailTab(standIn),
          {
            id: "cal",
            app: "calendar",
            url: standIn.calendarUrl,
            title: "",
          },
        ],
        selectedTabId: "gmail",
        titlebarApps: ["calendar", "drive"],
      },
    ],
    selectedProfileId: "p",
  });
  await writeSettings(userDataDir, { titlebarAppsPlacement: "titlebar" });
};

test("a click, or a double click, opens one new selected tab last, beside one of the same app; a middle or Cmd or Ctrl click a background tab, with Shift as well a selected one, and Shift a window of its own; Enter and Space with those keys do the same, and a right click nothing", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedClicks(userDataDir, standIn);

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const calendar = button(shell, "Calendar");
  const drive = button(shell, "Drive");
  const tabs = () => readTabs(userDataDir);

  await findPage(app, standIn.url);

  // Every later count is exact, so a second tab from the double click shows.
  await calendar.dblclick();
  await expect
    .poll(tabs)
    .toStrictEqual({ apps: ["gmail", "calendar", "calendar"], selected: 2 });
  await delay(REPEAT_OPEN_MS);

  const opened = ["gmail", "calendar", "calendar"];
  /**
   * Expects one more tab of `app`, last, and the selected tab's place, then
   * waits out the guard that takes a quick second press for a double click.
   */
  const expectOpened = async (appId: string, selected: number) => {
    opened.push(appId);
    await expect.poll(tabs).toStrictEqual({ apps: [...opened], selected });
    await delay(REPEAT_OPEN_MS);
  };

  await drive.click({ button: "middle" });
  await expectOpened("drive", 2);
  await drive.click({ modifiers: ["ControlOrMeta"] });
  await expectOpened("drive", 2);
  await drive.click({ modifiers: ["ControlOrMeta", "Shift"] });
  await expectOpened("drive", 5);

  await calendar.press("ControlOrMeta+Enter");
  await expectOpened("calendar", 5);
  await calendar.press("ControlOrMeta+Space");
  await expectOpened("calendar", 5);
  await calendar.press("ControlOrMeta+Shift+Enter");
  await expectOpened("calendar", 8);

  // Held, the key repeats; it opens once.
  await calendar.focus();
  await shell.keyboard.down("ControlOrMeta");
  await shell.keyboard.down("Enter");
  await shell.keyboard.down("Enter");
  await shell.keyboard.down("Enter");
  await shell.keyboard.up("Enter");
  await shell.keyboard.up("ControlOrMeta");
  await expectOpened("calendar", 8);

  if (isMacOS) {
    // The system's context click; and Ctrl+Enter is plain Enter there.
    await drive.click({ modifiers: ["Control"] });
    await calendar.press("Control+Enter");
    await expectOpened("calendar", opened.length);
  }

  await drive.click({ button: "right" });
  // A plain open after the right click, so a tab it made would show first.
  await calendar.press("Enter");
  await expectOpened("calendar", opened.length);

  await drive.click({ modifiers: ["Shift"] });
  await expect.poll(() => ownWindowCount(app)).toBe(1);
  await findTitlebar(app);
  await calendar.press("Shift+Enter");
  await expect.poll(() => ownWindowCount(app)).toBe(2);
  await expect.poll(() => ownTitlebars(app)).toBe(2);
  expect(await tabApps(userDataDir)).toStrictEqual([
    ...opened,
    "drive",
    "calendar",
  ]);
});

test("under Open Google apps in New window a click and a middle click each open a window of its own", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedClicks(userDataDir, standIn);
  await writeSettings(userDataDir, {
    titlebarAppsPlacement: "titlebar",
    openAppsIn: "windows",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");

  await findPage(app, standIn.url);
  await button(shell, "Drive").click();
  await expect.poll(() => ownWindowCount(app)).toBe(1);
  await findTitlebar(app);
  await button(shell, "Calendar").click({ button: "middle" });
  await expect.poll(() => ownWindowCount(app)).toBe(2);
  await expect.poll(() => ownTitlebars(app)).toBe(2);
  await expect.poll(() => readTabs(userDataDir)).toMatchObject({ selected: 0 });
});

test("a press on a button closes an open Unified inbox and leaves the find bar open", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "home",
        name: "Home",
        tabs: [gmailTab(standIn)],
        selectedTabId: "gmail",
        titlebarApps: ["drive"],
      },
      {
        id: "work",
        name: "Work",
        tabs: [gmailTab(standIn)],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "home",
  });
  await writeSettings(userDataDir, { titlebarAppsPlacement: "titlebar" });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const overlay = await findOverlayDocument(app);
  const drive = button(shell, "Drive");

  await findPage(app, standIn.url);
  await clickMenuItem(app, "inbox.toggle");
  await expect(
    overlay.getByRole("dialog", { name: "Unified inbox" })
  ).toBeVisible();
  await drive.click({ button: "middle" });
  await expect(
    overlay.getByRole("dialog", { name: "Unified inbox" })
  ).toHaveCount(0);
  await expect
    .poll(() => tabApps(userDataDir))
    .toStrictEqual(["gmail", "drive"]);

  await clickMenuItem(app, "tab.find");

  const bar = overlay.getByRole("search", { name: "Find in page" });

  await expect(bar).toBeVisible();
  // Past the guard that takes a quick second press for a double click.
  await delay(REPEAT_OPEN_MS);
  await drive.click({ button: "middle" });
  await expect
    .poll(() => tabApps(userDataDir))
    .toStrictEqual(["gmail", "drive", "drive"]);
  await expect(bar).toBeVisible();
});

test("Display Auto draws three apps as buttons and four behind the one button, Collapsed the one button and Expanded every app, each shown at once", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "four",
        name: "Four",
        tabs: [gmailTab(standIn)],
        titlebarApps: ["calendar", "drive", "docs", "sheets"],
      },
      {
        id: "three",
        name: "Three",
        tabs: [gmailTab(standIn)],
        titlebarApps: ["calendar", "drive", "docs"],
      },
    ],
    selectedProfileId: "four",
  });
  await writeSettings(userDataDir, { titlebarAppsPlacement: "titlebar" });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const launcherButton = button(shell, "Open Google app");
  const profile = (name: string) =>
    titlebar(shell)
      .getByRole("group", { name: "Profiles" })
      .getByRole("button", { name: new RegExp(`^${name}`, "u") });

  await findPage(app, standIn.url);
  await expect(launcherButton).toBeVisible();
  await expect(launcherButton).toHaveAttribute("aria-pressed", "false");
  await expect(button(shell, "Calendar")).toHaveCount(0);

  await profile("Three").click();
  await expect(button(shell, "Docs")).toBeVisible();
  await expect(launcherButton).toHaveCount(0);

  const settings = await openSettings(app);
  const display = settings.getByRole("combobox", { name: "Display" });

  await openSection(settings, "Appearance");
  await display.click();
  await settings.getByRole("option", { name: "Collapsed" }).click();
  await expect(launcherButton).toBeVisible();
  await expect(button(shell, "Calendar")).toHaveCount(0);

  await display.click();
  await settings.getByRole("option", { name: "Expanded" }).click();
  await profile("Four").click();
  await expect(button(shell, "Sheets")).toBeVisible();
  await expect(launcherButton).toHaveCount(0);
});

/**
 * Home, Gmail alone, its Google app buttons Drive, Calendar and Docs among
 * Gmail, an id this build does not know and a repeat; Work, none. Collapsed,
 * in the title bar.
 */
const seedLauncher = async (userDataDir: string, standIn: StandIn) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "home",
        name: "Home",
        tabs: [gmailTab(standIn)],
        selectedTabId: "gmail",
        titlebarApps: ["drive", "gmail", "chat", "calendar", "docs", "drive"],
      },
      { id: "work", name: "Work", tabs: [gmailTab(standIn)] },
    ],
    selectedProfileId: "home",
  });
  await writeSettings(userDataDir, {
    titlebarAppsDisplay: "collapsed",
    titlebarAppsPlacement: "titlebar",
  });
};

test("the one button opens the chosen-apps launcher, pressed while open: the shown apps alone in order under Google apps, the field focused and filtering, No results., Space typed; Escape, the button again, a press outside and another profile close it, and New tab and it replace each other", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedLauncher(userDataDir, standIn);

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const overlay = await findOverlayDocument(app);
  const launcherButton = button(shell, "Open Google app");
  const dialog = overlay.getByRole("dialog", { name: "Open Google app" });
  const field = overlay.getByRole("combobox", { name: "Open Google app" });
  const options = overlay.getByRole("option");
  const newTab = overlay.getByRole("dialog", { name: "New tab" });

  await findPage(app, standIn.url);
  await launcherButton.click();
  await expect(dialog).toBeVisible();
  await expect(launcherButton).toHaveAttribute("aria-pressed", "true");
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("placeholder", "Search your Google apps");
  await expect(
    overlay.getByRole("listbox", { name: "Your Google apps" })
  ).toBeVisible();
  await expect(overlay.getByText("Google apps", { exact: true })).toBeVisible();
  await expect(options).toHaveText(["Drive", "Calendar", "Docs"]);
  await expect(
    overlay.getByRole("option", { name: "Drive", selected: true })
  ).toBeVisible();
  await expect(overlay.getByText("Bookmarks")).toHaveCount(0);
  await expect(overlay.getByText("No bookmarks yet")).toHaveCount(0);

  await field.fill("D");
  await expect(options).toHaveText(["Drive", "Calendar", "Docs"]);
  await field.fill("o");
  await expect(options).toHaveText(["Docs"]);
  await field.fill("zz");
  await expect(overlay.getByText("No results.")).toBeVisible();
  await expect(options).toHaveCount(0);
  await field.fill("");
  await field.press("Space");
  await expect(field).toHaveValue(" ");
  await expect(options).toHaveText(["Drive", "Calendar", "Docs"]);

  await overlay.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(launcherButton).toHaveAttribute("aria-pressed", "false");

  await launcherButton.click();
  await expect(dialog).toBeVisible();
  await launcherButton.click();
  await expect(dialog).toHaveCount(0);

  await launcherButton.click();
  await expect(dialog).toBeVisible();
  await overlay.mouse.click(4, 300);
  await expect(dialog).toHaveCount(0);

  await launcherButton.click();
  await expect(dialog).toBeVisible();
  await button(shell, "New tab").click();
  await expect(newTab).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await launcherButton.click();
  await expect(dialog).toBeVisible();
  await expect(newTab).toHaveCount(0);
  await clickMenuItem(app, "app.open");
  await expect(newTab).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(launcherButton).toHaveAttribute("aria-pressed", "false");

  await launcherButton.click();
  await expect(dialog).toBeVisible();
  await titlebar(shell)
    .getByRole("group", { name: "Profiles" })
    .getByRole("button", { name: /^Work/u })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(launcherButton).toHaveCount(0);
  expect(await tabApps(userDataDir)).toStrictEqual(["gmail"]);
});

test("a launcher row opens as its button would and closes it: Enter and a click a selected tab, a middle or Cmd or Ctrl click and Cmd or Ctrl+Enter a background one, with Shift as well a selected one, Shift a window of its own; a held Enter opens once", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedLauncher(userDataDir, standIn);

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const overlay = await findOverlayDocument(app);
  const launcherButton = button(shell, "Open Google app");
  const dialog = overlay.getByRole("dialog", { name: "Open Google app" });
  const field = overlay.getByRole("combobox", { name: "Open Google app" });
  const row = (name: string) => overlay.getByRole("option", { name });
  const tabs = () => readTabs(userDataDir);
  const opened = ["gmail"];
  /**
   * Expects one more tab of `appId`, last, the selected tab's place, and the
   * launcher closed, then waits out the double click's guard.
   */
  const expectOpened = async (appId: string, selected: number) => {
    opened.push(appId);
    await expect.poll(tabs).toStrictEqual({ apps: [...opened], selected });
    await expect(dialog).toHaveCount(0);
    await delay(REPEAT_OPEN_MS);
  };
  const openLauncher = async () => {
    await launcherButton.click();
    await expect(dialog).toBeVisible();
  };
  /** Opens the launcher with the row of `name` alone, highlighted. */
  const highlight = async (name: string) => {
    await openLauncher();
    await field.fill(name);
    await expect(row(name)).toHaveAttribute("aria-selected", "true");
  };

  await findPage(app, standIn.url);

  await highlight("Drive");
  await field.press("Enter");
  await expectOpened("drive", 1);

  await openLauncher();
  await row("Calendar").click();
  await expectOpened("calendar", 2);

  await openLauncher();
  await row("Calendar").click({ button: "middle" });
  await expectOpened("calendar", 2);
  await openLauncher();
  await row("Drive").click({ modifiers: ["ControlOrMeta"] });
  await expectOpened("drive", 2);
  await openLauncher();
  await row("Drive").click({ modifiers: ["ControlOrMeta", "Shift"] });
  await expectOpened("drive", 5);

  await highlight("Calendar");
  await field.press("ControlOrMeta+Enter");
  await expectOpened("calendar", 5);
  await highlight("Calendar");
  await field.press("ControlOrMeta+Shift+Enter");
  await expectOpened("calendar", 7);

  // Held, the key repeats; it opens once. The repeats are sent at once, since
  // Playwright's own arrive after the launcher has closed.
  await highlight("Drive");
  await field.evaluate((input, mac) => {
    for (const repeat of [false, true, true]) {
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          repeat,
          metaKey: mac,
          ctrlKey: !mac,
          bubbles: true,
          cancelable: true,
        })
      );
    }
  }, isMacOS);
  await expectOpened("drive", 7);

  if (isMacOS) {
    // Ctrl is no modifier of its own there: Ctrl+Enter is plain Enter.
    await highlight("Drive");
    await field.press("Control+Enter");
    await expectOpened("drive", 9);
  }

  await highlight("Drive");
  await field.press("Shift+Enter");
  await expect.poll(() => ownWindowCount(app)).toBe(1);
  await findTitlebar(app);
  await expect(dialog).toHaveCount(0);
  await openLauncher();
  await row("Calendar").click({ modifiers: ["Shift"] });
  await expect.poll(() => ownWindowCount(app)).toBe(2);
  await expect.poll(() => ownTitlebars(app)).toBe(2);
  expect(await tabApps(userDataDir)).toStrictEqual([
    ...opened,
    "drive",
    "calendar",
  ]);
});

/** An element's box, rounded to the pixel. */
const box = async (locator: Locator) => {
  const found = await locator.boundingBox();

  return found
    ? {
        left: Math.round(found.x),
        top: Math.round(found.y),
        width: Math.round(found.width),
        bottom: Math.round(found.y + found.height),
      }
    : undefined;
};

/**
 * Where the sidebar's one button sits against New tab above it: the gap
 * between them, and how far their left edges and widths differ.
 */
const underNewTab = async (shell: Page) => {
  const newTab = await box(
    shell.getByRole("button", { name: "New tab", exact: true })
  );
  const apps = await box(
    shell.getByRole("button", { name: "Open Google app", exact: true })
  );

  return newTab && apps
    ? {
        gap: apps.top - newTab.bottom,
        left: apps.left - newTab.left,
        width: apps.width - newTab.width,
      }
    : undefined;
};

test("Placement Sidebar holds a one-tab profile's sidebar open narrow with or without apps and draws the one button under New tab, narrow and wide, whatever Display says; hidden by the Sidebar toggle it is nowhere, and Settings' Placement holds and lets go at once", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const calendar = (id: string) => ({
    id,
    app: "calendar",
    url: standIn.calendarUrl,
    title: id,
  });

  await writeState(userDataDir, {
    profiles: [
      {
        id: "one",
        name: "One",
        tabs: [gmailTab(standIn)],
        titlebarApps: ["drive", "calendar"],
      },
      { id: "none", name: "None", tabs: [gmailTab(standIn)] },
      {
        id: "wide",
        name: "Wide",
        tabs: [gmailTab(standIn), calendar("c1"), calendar("c2")],
        titlebarApps: ["drive"],
      },
    ],
    selectedProfileId: "one",
  });
  await writeSettings(userDataDir, {
    titlebarAppsDisplay: "expanded",
    titlebarAppsPlacement: "sidebar",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const overlay = await findOverlayDocument(app);
  const tabList = shell.getByRole("tablist", { name: "Tabs" });
  const appsButton = shell.getByRole("button", {
    name: "Open Google app",
    exact: true,
  });
  const dialog = overlay.getByRole("dialog", { name: "Open Google app" });
  const narrow = shell.getByRole("button", { name: "Expand sidebar" });
  const wide = shell.getByRole("button", { name: "Collapse sidebar" });
  const profile = (name: string) =>
    titlebar(shell)
      .getByRole("group", { name: "Profiles" })
      .getByRole("button", { name: new RegExp(`^${name}`, "u") });

  await findPage(app, standIn.url);
  await expect(tabList).toBeVisible();
  await expect(narrow).toHaveCount(1);
  await expect(appsButton).toBeVisible();
  await expect(button(shell, "Open Google app")).toHaveCount(0);
  await expect(button(shell, "Drive")).toHaveCount(0);
  await expect
    .poll(() => underNewTab(shell))
    .toStrictEqual({ gap: 8, left: 0, width: 0 });

  await appsButton.click();
  await expect(dialog).toBeVisible();
  await expect(appsButton).toHaveAttribute("aria-pressed", "true");
  await expect(overlay.getByRole("option")).toHaveText(["Drive", "Calendar"]);
  await appsButton.click();
  await expect(dialog).toHaveCount(0);
  await expect(appsButton).toHaveAttribute("aria-pressed", "false");

  await button(shell, "Sidebar").click();
  await expect(tabList).toHaveCount(0);
  await expect(appsButton).toHaveCount(0);
  await expect(button(shell, "Drive")).toHaveCount(0);

  // Another profile ends the choice made by hand.
  await profile("None").click();
  await expect(tabList).toBeVisible();
  await expect(narrow).toHaveCount(1);
  await expect(appsButton).toHaveCount(0);

  await profile("Wide").click();
  await expect(wide).toHaveCount(1);
  await expect(appsButton).toBeVisible();
  await expect
    .poll(() => underNewTab(shell))
    .toStrictEqual({ gap: 4, left: 0, width: 0 });

  await profile("One").click();
  await expect(appsButton).toBeVisible();

  const settings = await openSettings(app);
  const placement = settings.getByRole("combobox", { name: "Placement" });

  await openSection(settings, "Appearance");
  await placement.click();
  await settings.getByRole("option", { name: "Title bar" }).click();
  await expect(tabList).toHaveCount(0);
  await expect(button(shell, "Drive")).toBeVisible();
  await expect(button(shell, "Calendar")).toBeVisible();

  await placement.click();
  await settings.getByRole("option", { name: "Sidebar" }).click();
  await expect(tabList).toBeVisible();
  await expect(button(shell, "Drive")).toHaveCount(0);
  await expect(appsButton).toBeVisible();
});

test("Placement Auto draws the control in the title bar while the sidebar is hidden, by the rule or by hand, three apps as buttons and four as the one button, and the one button at the sidebar's foot while it shows, by the rule or by hand, narrow or wide", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const three = ["drive", "calendar", "docs"];
  const calendar = (id: string) => ({
    id,
    app: "calendar",
    url: standIn.calendarUrl,
    title: id,
  });

  await writeState(userDataDir, {
    profiles: [
      {
        id: "three",
        name: "Three",
        tabs: [gmailTab(standIn)],
        titlebarApps: three,
      },
      {
        id: "four",
        name: "Four",
        tabs: [gmailTab(standIn)],
        titlebarApps: [...three, "sheets"],
      },
      {
        id: "narrow",
        name: "Narrow",
        tabs: [gmailTab(standIn), calendar("c1")],
        titlebarApps: three,
      },
      {
        id: "wide",
        name: "Wide",
        tabs: [gmailTab(standIn), calendar("c1"), calendar("c2")],
        titlebarApps: three,
      },
    ],
    selectedProfileId: "three",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const overlay = await findOverlayDocument(app);
  const tabList = shell.getByRole("tablist", { name: "Tabs" });
  const appsButton = shell.getByRole("button", {
    name: "Open Google app",
    exact: true,
  });
  const dialog = overlay.getByRole("dialog", { name: "Open Google app" });
  const profile = (name: string) =>
    titlebar(shell)
      .getByRole("group", { name: "Profiles" })
      .getByRole("button", { name: new RegExp(`^${name}`, "u") });
  /** The control at the sidebar's foot as the one button, none of it in the title bar. */
  const inSidebar = async () => {
    await expect(tabList).toBeVisible();
    await expect(appsButton).toBeVisible();
    await expect(button(shell, "Open Google app")).toHaveCount(0);
    await expect(button(shell, "Docs")).toHaveCount(0);
  };

  await findPage(app, standIn.url);
  await expect(tabList).toHaveCount(0);
  await expect(button(shell, "Docs")).toBeVisible();
  await expect(appsButton).toHaveCount(0);

  await profile("Four").click();
  await expect(button(shell, "Sheets")).toHaveCount(0);
  await expect(button(shell, "Open Google app")).toBeVisible();

  await profile("Three").click();
  await button(shell, "Sidebar").click();
  await inSidebar();

  await profile("Narrow").click();
  await expect(
    shell.getByRole("button", { name: "Expand sidebar" })
  ).toHaveCount(1);
  await inSidebar();
  await button(shell, "Sidebar").click();
  await expect(tabList).toHaveCount(0);
  await expect(button(shell, "Docs")).toBeVisible();

  await profile("Wide").click();
  await expect(
    shell.getByRole("button", { name: "Collapse sidebar" })
  ).toHaveCount(1);
  await inSidebar();
  await appsButton.click();
  await expect(overlay.getByRole("option")).toHaveText([
    "Drive",
    "Calendar",
    "Docs",
  ]);
  await overlay.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});
