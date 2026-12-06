// The Google app buttons in the main window's title bar: where and in which
// order they show, and how each click or key on one opens its app.
import type { ElectronApplication, Locator, Page } from "@playwright/test";

import { OWN_WINDOW_FRAME_PREFIX } from "#core/own-window.ts";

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

test("a click opens a new selected tab last, beside one of the same app; a middle or Cmd or Ctrl click a background tab, with Shift as well a selected one, and Shift a window of its own; Enter and Space with those keys do the same, and a right click nothing", async ({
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

  await calendar.click();
  await expect
    .poll(tabs)
    .toStrictEqual({ apps: ["gmail", "calendar", "calendar"], selected: 2 });

  const opened = ["gmail", "calendar", "calendar"];
  /** Expects one more tab of `app`, last, and the selected tab's place. */
  const expectOpened = async (appId: string, selected: number) => {
    opened.push(appId);
    await expect.poll(tabs).toStrictEqual({ apps: [...opened], selected });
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
  await drive.click({ button: "middle" });
  await expect
    .poll(() => tabApps(userDataDir))
    .toStrictEqual(["gmail", "drive", "drive"]);
  await expect(bar).toBeVisible();
});
