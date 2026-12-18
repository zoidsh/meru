import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication, Locator, Page } from "@playwright/test";

// The free version's gates after the profiles': what each Pro capability
// leaves undone with no license, what Settings shows of it, and that a
// license activated while running brings it back with nothing stored lost.
// Each entitlement is reached through its stored file and the stand-in
// server the suite's build holds in place of the entitlement API.
import { DAY } from "#core/entitlement.ts";

import {
  NO_TRIAL,
  SHELL_URL,
  expect,
  findPage,
  readState,
  readOpenedExternally,
  readSounds,
  readUnreadTotal,
  retitle,
  stubSystemBrowser,
  test,
  writeSettings,
  writeState,
  shownLabel,
} from "./lib/app.ts";
import {
  openProfiles,
  openSection,
  openSettings,
  profileRow,
  switchNamed,
} from "./lib/settings.ts";
import {
  THEMES,
  emulateTheme,
  onlyWithShots,
  shootWindow,
  shotPath,
} from "./lib/shots.ts";
import {
  ANY_SESSION,
  BLOCKER_IMAGES,
  BLOCKER_WITHOUT_AD,
  ELSEWHERE_URL,
  GMAIL_PARTS,
  LABEL_GREY,
  labelPart,
  listing,
  showLabel,
} from "./lib/stand-in.ts";
import type { BlockerImage, StandIn } from "./lib/stand-in.ts";

/** One profile, Home, with its Gmail tab, and whatever else the state holds. */
const seedOneProfile = (
  userDataDir: string,
  standIn: StandIn,
  extra: Record<string, unknown> = {},
  profileExtra: Record<string, unknown> = {}
) =>
  writeState(userDataDir, {
    profiles: [
      {
        id: "home",
        name: "Home",
        tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "gmail",
        ...profileExtra,
      },
    ],
    selectedProfileId: "home",
    ...extra,
  });

/** The titles of the notifications the suite's build captured in place of showing them. */
const notified = (app: ElectronApplication) =>
  app.evaluate(() =>
    (
      Reflect.get(globalThis, "meruTestNotifications") as { title: string }[]
    ).map(({ title }) => title)
  );

/** Mail 2 arrives after mail 1, which the first poll found. */
const arrive = async (
  app: ElectronApplication,
  gmail: Page,
  standIn: StandIn,
  extra: Record<string, unknown> = {}
) => {
  await expect.poll(() => readUnreadTotal(app)).toBe(1);
  standIn.setFeed(ANY_SESSION, { ...listing("2", "1"), ...extra });
  await retitle(gmail, "Inbox (2)");
  await expect.poll(() => readUnreadTotal(app)).toBe(2);
};

/** The application menu's submenu labelled `label` or with Pro after it, as an item is read. */
const menuNamed = async (app: ElectronApplication, label: string) => {
  const items = await app.evaluate(({ Menu }) =>
    (Menu.getApplicationMenu()?.items ?? [])
      .flatMap((menu) => menu.submenu?.items ?? [])
      .map((item) => ({
        label: item.label,
        badge: item.badge?.content,
        enabled: item.enabled,
      }))
  );
  const item = items.find(({ label: shown }) =>
    [label, `${label} (Pro)`].includes(shownLabel(shown) ?? "")
  );

  return {
    label: shownLabel(item?.label),
    badge: item?.badge,
    enabled: item?.enabled,
  };
};

const KEY = "MERU-TEST-AAAA-BBBB-CCCC-7Q2K";

const SETTINGS_FILE = "settings.json";

const readStored = (userDataDir: string, file: string) =>
  readFile(path.join(userDataDir, file), "utf-8");

/** Personal and Work, each with its Gmail tab, Personal selected. */
const seedTwoProfiles = (
  userDataDir: string,
  standIn: StandIn,
  extra: Record<string, unknown> = {}
) =>
  writeState(userDataDir, {
    profiles: ["personal", "work"].map((id) => ({
      id,
      name: id === "work" ? "Work" : "Personal",
      tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
      selectedTabId: "gmail",
    })),
    selectedProfileId: "personal",
    ...extra,
  });

const snapshot = (app: ElectronApplication) =>
  app.evaluate(() =>
    (
      Reflect.get(globalThis, "meruTestEntitlement") as {
        snapshot: () => { status: string };
      }
    ).snapshot()
  );

/** Launches with a trial the stand-in remembers as ended, so the run is free. */
const launchFree = async (
  launchApp: (env?: Record<string, string>) => Promise<ElectronApplication>,
  userDataDir: string,
  standIn: StandIn
) => {
  await writeFile(
    path.join(userDataDir, "entitlement-stub.json"),
    JSON.stringify({ trialStartedAt: Date.now() - 15 * DAY, licenses: {} })
  );

  const app = await launchApp(NO_TRIAL);
  const shell = await findPage(app, SHELL_URL);

  await expect
    .poll(() => snapshot(app))
    .toMatchObject({ status: "trialEnded" });
  const gmail = await findPage(app, standIn.url);

  return { app, shell, gmail };
};

/** Activates a license from Settings' Meru Pro page, as a person would. */
const activate = async (page: Page) => {
  await openSection(page, "Meru Pro");
  await page.getByRole("button", { name: "Enter license key…" }).click();
  await page.getByRole("textbox", { name: "License key" }).fill(KEY);
  await page.getByRole("button", { name: "Activate" }).click();
  // Shown once main holds the license, not merely once the dialog closes.
  await expect(
    page.getByRole("button", { name: "Change license key" })
  ).toBeVisible();
};

/** The application menu's item: its label, any badge, which no item may carry, and whether it is enabled. */
const menuItem = (app: ElectronApplication, id: string) =>
  app
    .evaluate(({ Menu }, itemId) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById(itemId);

      return {
        label: item?.label,
        badge: item?.badge?.content,
        enabled: item?.enabled,
      };
    }, id)
    .then((item) => ({ ...item, label: shownLabel(item.label) }));

/** How a disabled item says Pro, on every platform. */
const proItem = (label: string) => ({
  label: `${label} (Pro)`,
  badge: undefined,
  enabled: false,
});

const titlebar = (shell: Page) =>
  shell.getByRole("banner", { name: "Title bar" });

const badgeOf = (page: Page, label: string) =>
  page.getByRole("button", { name: `Meru Pro ${label}`, exact: true });

test("the free version offers no unified inbox, shows its title bar switch as a Pro row, and keeps what is stored", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedTwoProfiles(userDataDir, standIn);
  await writeSettings(userDataDir, {
    titlebarUnifiedInbox: true,
    profiles: { personal: { unifiedInbox: false } },
  });

  const settingsBefore = await readStored(userDataDir, SETTINGS_FILE);
  const { app, shell } = await launchFree(launchApp, userDataDir, standIn);

  await expect
    .poll(() => menuItem(app, "inbox.toggle"))
    .toStrictEqual(proItem("Unified Inbox"));
  await expect(
    titlebar(shell).getByRole("button", { name: "Unified inbox", exact: true })
  ).toHaveCount(0);

  const page = await openSettings(app);

  await openSection(page, "Appearance");
  await expect(switchNamed(page, "Unified inbox")).toBeDisabled();
  await expect(switchNamed(page, "Unified inbox")).not.toBeChecked();
  await expect(badgeOf(page, "Unified inbox")).toBeVisible();
  await expect(badgeOf(page, "Downloads")).toHaveCount(0);
  await expect(readStored(userDataDir, SETTINGS_FILE)).resolves.toBe(
    settingsBefore
  );

  await activate(page);
  await openSection(page, "Appearance");
  await expect(switchNamed(page, "Unified inbox")).toBeChecked();
  await expect(switchNamed(page, "Unified inbox")).toBeEnabled();
  await expect(badgeOf(page, "Unified inbox")).toHaveCount(0);
  await expect
    .poll(() => menuItem(app, "inbox.toggle"))
    .toStrictEqual({ label: "Unified Inbox", badge: undefined, enabled: true });
  await expect(
    titlebar(shell).getByRole("button", { name: "Unified inbox", exact: true })
  ).toBeVisible();
});

const DO_NOT_DISTURB = { until: null };
const QUIET_ALL_DAY = [{ start: "00:00", end: "00:00" }];

const PRIMARY = "^sq_ig_i_personal";

const categories = (page: Page) =>
  page.getByRole("combobox", { name: "Categories to monitor" });

test("the free version holds no mail by Do Not Disturb, quiet hours or important only, counts Primary alone, shows no moon, and keeps all four stored", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedOneProfile(
    userDataDir,
    standIn,
    { doNotDisturb: DO_NOT_DISTURB },
    { tabbedInbox: true }
  );
  await writeSettings(userDataDir, {
    quietHours: QUIET_ALL_DAY,
    notificationImportantOnly: true,
    titlebarDoNotDisturb: true,
    inboxCategories: "all",
  });
  standIn.setFeed(ANY_SESSION, { ...listing("1"), primary: ["1"] });

  const settingsBefore = await readStored(userDataDir, SETTINGS_FILE);
  const { app, shell, gmail } = await launchFree(
    launchApp,
    userDataDir,
    standIn
  );

  await arrive(app, gmail, standIn, { important: [], primary: ["2", "1"] });
  await expect.poll(() => notified(app)).toStrictEqual(["Sender 2"]);
  // A promotion, which the whole inbox lists and Primary does not.
  standIn.setFeed(ANY_SESSION, {
    ...listing("3", "2", "1"),
    important: [],
    primary: ["2", "1"],
  });

  const asked = standIn.feedLabels.length;

  await retitle(gmail, "Inbox (3)");
  await expect.poll(() => standIn.feedLabels.length).toBeGreaterThan(asked);
  expect(new Set(standIn.feedLabels)).toStrictEqual(new Set([PRIMARY]));
  await expect.poll(() => readUnreadTotal(app)).toBe(2);
  await expect(
    titlebar(shell).getByRole("button", { name: "Do Not Disturb" })
  ).toHaveCount(0);
  await expect
    .poll(() => menuNamed(app, "Do Not Disturb"))
    .toStrictEqual(proItem("Do Not Disturb"));

  const page = await openSettings(app);

  await expect(switchNamed(page, "Do Not Disturb")).toBeDisabled();
  await expect(switchNamed(page, "Do Not Disturb")).not.toBeChecked();
  await expect(switchNamed(page, "Only important mail")).toBeDisabled();
  await expect(switchNamed(page, "Only important mail")).not.toBeChecked();
  await expect(page.getByRole("group", { name: "Quiet hours 1" })).toHaveCount(
    0
  );
  await expect(
    page.getByRole("button", { name: "Add", exact: true })
  ).toBeDisabled();
  await expect(categories(page)).toBeDisabled();
  await expect(categories(page)).toContainText("Primary only");

  for (const label of [
    "Do Not Disturb",
    "Only important mail",
    "Quiet hours",
    "Categories to monitor",
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- one row after another
    await expect(badgeOf(page, label)).toBeVisible();
  }

  await expect(badgeOf(page, "Allow notifications")).toHaveCount(0);
  await openSection(page, "Appearance");
  await expect(switchNamed(page, "Do Not Disturb")).toBeDisabled();
  await expect(badgeOf(page, "Do Not Disturb")).toBeVisible();
  await expect(readStored(userDataDir, SETTINGS_FILE)).resolves.toBe(
    settingsBefore
  );
  await expect(
    readState<{ doNotDisturb?: unknown }>(userDataDir)
  ).resolves.toMatchObject({ doNotDisturb: DO_NOT_DISTURB });

  await activate(page);
  await expect.poll(() => standIn.feedLabels.at(-1)).toBe("");
  await expect.poll(() => readUnreadTotal(app)).toBe(3);
  await expect(
    titlebar(shell).getByRole("button", { name: "Do Not Disturb" })
  ).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() => menuNamed(app, "Do Not Disturb"))
    .toStrictEqual({
      label: "Do Not Disturb",
      badge: undefined,
      enabled: true,
    });
  await openSection(page, "Notifications");
  await expect(switchNamed(page, "Do Not Disturb")).toBeChecked();
  await expect(switchNamed(page, "Only important mail")).toBeChecked();
  await expect(
    page.getByRole("group", { name: "Quiet hours 1" })
  ).toBeVisible();
  await expect(categories(page)).toContainText("All categories");
});

test("the free version shows the feed's count whatever Unread count preference is stored, shows the row as a Pro row reading Inbox only, and a license applies the stored choice at once", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedOneProfile(userDataDir, standIn);
  await writeSettings(userDataDir, { unreadCountSection: "firstSection" });
  standIn.setFeed(ANY_SESSION, { unreadCount: 2 });
  standIn.setInboxCount("1 : 2");

  const settingsBefore = await readStored(userDataDir, SETTINGS_FILE);
  const { app, gmail } = await launchFree(launchApp, userDataDir, standIn);

  await expect(gmail.getByText("1 : 2", { exact: true })).toBeVisible();
  await expect.poll(() => readUnreadTotal(app)).toBe(2);

  const page = await openSettings(app);
  const section = page.getByRole("combobox", {
    name: "Unread count preference",
  });

  await expect(section).toBeDisabled();
  await expect(section).toContainText("Inbox only");
  await expect(badgeOf(page, "Unread count preference")).toBeVisible();
  // Still 2 once Settings is up, the page having reported long since.
  expect(await readUnreadTotal(app)).toBe(2);
  await expect(readStored(userDataDir, SETTINGS_FILE)).resolves.toBe(
    settingsBefore
  );

  await activate(page);
  await expect.poll(() => readUnreadTotal(app)).toBe(1);
  await openSection(page, "Notifications");
  await expect(section).toBeEnabled();
  await expect(section).toContainText("First section only");
});

const CODE = "493021";

const codeMail = (id: string) => ({
  id,
  subject: "Your verification code",
  summary: `Use ${CODE} to finish signing in`,
  senderName: "Example",
  senderAddress: "no-reply@example.com",
});

const plainMail = {
  id: "1",
  subject: "Lunch",
  summary: "Are we still on?",
  senderName: "Ada",
  senderAddress: "ada@example.com",
};

/** The notifications the suite's build captured, as title and body. */
const notifications = (app: ElectronApplication) =>
  app.evaluate(() =>
    (
      Reflect.get(globalThis, "meruTestNotifications") as {
        title: string;
        body: string;
      }[]
    ).map(({ title, body }) => ({ title, body }))
  );

/** What the suite's build would have written to the clipboard. */
const copied = (app: ElectronApplication) =>
  app.evaluate(() => [
    ...((Reflect.get(globalThis, "meruTestClipboard") as
      | string[]
      | undefined) ?? []),
  ]);

test("the free version finds no verification code, so its mail is notified as any other, and its four rows are Pro rows", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedOneProfile(userDataDir, standIn);
  await writeSettings(userDataDir, {
    verificationCodeCopyMode: "immediately",
    verificationCodeAfterCopy: "trash",
  });
  standIn.setFeed(ANY_SESSION, { unreadCount: 1, mail: [plainMail] });

  const settingsBefore = await readStored(userDataDir, SETTINGS_FILE);
  const { app, gmail } = await launchFree(launchApp, userDataDir, standIn);

  await expect.poll(() => readUnreadTotal(app)).toBe(1);
  standIn.setFeed(ANY_SESSION, {
    unreadCount: 2,
    mail: [codeMail("2"), plainMail],
  });
  await retitle(gmail, "Inbox (2)");
  await expect
    .poll(() => notifications(app))
    .toStrictEqual([
      {
        title: "Example",
        body: `Your verification code\nUse ${CODE} to finish signing in`,
      },
    ]);
  expect(await copied(app)).toStrictEqual([]);
  expect(standIn.actions).toStrictEqual([]);

  const page = await openSettings(app);

  await openSection(page, "Gmail");
  await expect(switchNamed(page, "Find verification codes")).toBeDisabled();
  await expect(switchNamed(page, "Find verification codes")).not.toBeChecked();
  await expect(
    page.getByRole("combobox", { name: "After copying" })
  ).toContainText("Move to Trash");
  await expect(
    page.getByRole("combobox", { name: "After copying" })
  ).toBeDisabled();
  await expect(
    page.getByRole("combobox", { name: "Copy code" })
  ).toBeDisabled();

  await expect(switchNamed(page, "Show during Do Not Disturb")).toBeDisabled();

  for (const label of [
    "Find verification codes",
    "Show during Do Not Disturb",
    "Copy code",
    "After copying",
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- one row after another
    await expect(badgeOf(page, label)).toBeVisible();
  }

  await expect(
    page.getByText("Turn on Find verification codes first.")
  ).toHaveCount(0);
  await expect(readStored(userDataDir, SETTINGS_FILE)).resolves.toBe(
    settingsBefore
  );

  await activate(page);
  await openSection(page, "Gmail");
  await expect(switchNamed(page, "Find verification codes")).toBeChecked();
  standIn.setFeed(ANY_SESSION, {
    unreadCount: 3,
    mail: [codeMail("3"), codeMail("2"), plainMail],
  });
  await retitle(gmail, "Inbox (3)");
  await expect.poll(() => copied(app)).toStrictEqual([CODE]);
});

const sounds = readSounds;

/** Each notification captured, as its title and whether it was silent. */
const silences = (app: ElectronApplication) =>
  app.evaluate(() =>
    (
      Reflect.get(globalThis, "meruTestNotifications") as {
        title: string;
        silent?: boolean;
      }[]
    ).map(({ title, silent }) => ({ title, silent }))
  );

test("the free version plays each role's default at its volume for the system's sound or another, previews only those, and shows both sound rows as Pro rows", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedOneProfile(userDataDir, standIn);
  await writeSettings(userDataDir, {
    notificationSound: "system",
    otherNotificationSound: "glint",
    notificationSoundVolume: 0.4,
  });
  standIn.setFeed(ANY_SESSION, listing("1"));

  const settingsBefore = await readStored(userDataDir, SETTINGS_FILE);
  const { app, gmail } = await launchFree(launchApp, userDataDir, standIn);

  await arrive(app, gmail, standIn);
  await expect
    .poll(() => silences(app))
    .toStrictEqual([{ title: "Sender 2", silent: true }]);
  expect(await sounds(app)).toStrictEqual([{ sound: "welcome", volume: 0.4 }]);

  const page = await openSettings(app);
  const sound = page.getByRole("combobox", { name: "New email sound" });
  const other = page.getByRole("combobox", {
    name: "Other notifications sound",
  });

  await expect(sound).toBeDisabled();
  await expect(sound).toContainText("Welcome");
  await expect(other).toBeDisabled();
  await expect(other).toContainText("Nod");
  await expect(badgeOf(page, "New email sound")).toBeVisible();
  await expect(badgeOf(page, "Other notifications sound")).toBeVisible();
  await expect(badgeOf(page, "Volume")).toHaveCount(0);
  await page.getByRole("button", { name: "Play new email sound" }).click();
  await expect.poll(() => sounds(app)).toHaveLength(2);
  await page
    .getByRole("button", { name: "Play other notifications sound" })
    .click();
  await expect
    .poll(() => sounds(app))
    .toStrictEqual([
      { sound: "welcome", volume: 0.4 },
      { sound: "welcome", volume: 0.4 },
      { sound: "nod", volume: 0.4 },
    ]);
  await expect(readStored(userDataDir, SETTINGS_FILE)).resolves.toBe(
    settingsBefore
  );

  await activate(page);
  await openSection(page, "Notifications");
  await expect(sound).toBeEnabled();
  await expect(sound).toContainText("System");
  await expect(other).toContainText("Glint");
  await expect(
    page.getByRole("button", { name: "Play new email sound" })
  ).toBeDisabled();
});

const USER_STYLES = "body { outline: 3px solid rgb(1, 2, 3) !important; }";

const outline = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).outlineColor);

/**
 * Has main record each sheet it sends a page on the user styles channel.
 * Electron's own frame `send` is wrapped, as nothing of Meru's records what
 * a page was sent, and only then can a test know the free sheet has arrived.
 */
const recordUserStyles = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    const frame = BrowserWindow.getAllWindows()[0]?.webContents.mainFrame;

    if (!frame) {
      throw new Error("The app has no window");
    }

    const prototype = Object.getPrototypeOf(frame) as {
      send: (channel: string, ...args: unknown[]) => void;
    };
    const { send: original } = prototype;
    const sent: unknown[] = [];

    Reflect.set(globalThis, "meruTestUserStyles", sent);
    prototype.send = function send(channel, ...args) {
      if (channel === "gmail:user-styles") {
        sent.push(args[0]);
      }

      original.call(this, channel, ...args);
    };
  });

const sentUserStyles = (app: ElectronApplication) =>
  app.evaluate(() => [
    ...(Reflect.get(globalThis, "meruTestUserStyles") as unknown[]),
  ]);

test("the free version loads no user styles into Gmail's page and leaves the file as it is, and a license loads them at the next load", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const file = path.join(userDataDir, "gmail-user-styles.css");

  await seedOneProfile(userDataDir, standIn);
  await writeFile(file, USER_STYLES);

  const { app, gmail } = await launchFree(launchApp, userDataDir, standIn);

  await recordUserStyles(app);
  await gmail.reload();
  await expect.poll(() => sentUserStyles(app)).toStrictEqual([""]);
  expect(await outline(gmail)).not.toBe("rgb(1, 2, 3)");
  await expect(readFile(file, "utf-8")).resolves.toBe(USER_STYLES);

  const page = await openSettings(app);

  await activate(page);
  await gmail.reload();
  await expect.poll(() => sentUserStyles(app)).toStrictEqual(["", USER_STYLES]);
  await expect.poll(() => outline(gmail)).toBe("rgb(1, 2, 3)");
});

/** The labels of the application menu's items that run a saved search, in order. */
const menuSearches = (app: ElectronApplication) =>
  app
    .evaluate(({ Menu }) => {
      const labels: string[] = [];
      const walk = (menu: Electron.Menu | null | undefined) => {
        for (const item of menu?.items ?? []) {
          // An item made without an id has none.
          if (
            (item.id as string | undefined)?.startsWith("savedSearch.open.")
          ) {
            labels.push(item.label);
          }

          walk(item.submenu);
        }
      };

      walk(Menu.getApplicationMenu());

      return labels;
    })
    .then((labels) => labels.map(shownLabel));

test("the free version lists no saved search or bookmark and saves none, shows each card's Manage… and the title bar switch as Pro, offers no Saved searches card or button, and keeps each one stored", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const searches = [
    { id: "a", query: "is:unread" },
    { id: "b", query: "has:attachment", label: "Files" },
  ];
  const bookmarks = [
    {
      id: "m",
      url: "https://docs.google.com/document/d/m/edit",
      title: "Roadmap",
      app: "docs",
    },
  ];

  await writeState(userDataDir, {
    profiles: [
      {
        id: "home",
        name: "Home",
        tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "gmail",
        savedSearches: searches,
        bookmarks,
      },
    ],
    selectedProfileId: "home",
  });
  await writeSettings(userDataDir, { titlebarSavedSearches: true });

  const settingsBefore = await readStored(userDataDir, SETTINGS_FILE);
  const { app, gmail, shell } = await launchFree(
    launchApp,
    userDataDir,
    standIn
  );
  const savedSearchesButton = titlebar(shell).getByRole("button", {
    name: "Saved searches",
    exact: true,
  });

  await gmail.evaluate(() => {
    location.hash = "#search/is%3Astarred";
  });
  await expect
    .poll(() => menuItem(app, "savedSearch.save"))
    .toStrictEqual(proItem("Save Current Search"));
  expect(await menuSearches(app)).toStrictEqual([]);
  expect(await menuItem(app, "savedSearches.toggle")).toStrictEqual(
    proItem("Show Saved Searches")
  );
  await expect(savedSearchesButton).toHaveCount(0);

  const page = await openSettings(app);

  await openProfiles(page);
  await profileRow(page, "Home").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Home");
  await expect(
    page.getByRole("button", { name: "Manage saved searches", exact: true })
  ).toBeDisabled();
  await expect(badgeOf(page, "Manage saved searches")).toBeVisible();
  await expect(page.getByRole("group", { name: "Files" })).toHaveCount(0);
  await expect(
    page.getByText("You haven't saved any searches yet.")
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Manage bookmarks", exact: true })
  ).toBeDisabled();
  await expect(badgeOf(page, "Manage bookmarks")).toBeVisible();
  await expect(
    page.getByText("You haven't bookmarked any pages yet.")
  ).toBeVisible();
  await expect(
    readState<{ profiles: { savedSearches?: unknown; bookmarks?: unknown }[] }>(
      userDataDir
    )
  ).resolves.toMatchObject({
    profiles: [{ savedSearches: searches, bookmarks }],
  });

  await openSection(page, "Appearance");
  await expect(switchNamed(page, "Saved searches")).toBeDisabled();
  await expect(switchNamed(page, "Saved searches")).not.toBeChecked();
  await expect(badgeOf(page, "Saved searches")).toBeVisible();
  await expect(readStored(userDataDir, SETTINGS_FILE)).resolves.toBe(
    settingsBefore
  );

  await activate(page);
  await expect
    .poll(() => menuSearches(app))
    .toStrictEqual(["is:unread", "Files"]);
  await openSection(page, "Appearance");
  await expect(switchNamed(page, "Saved searches")).toBeChecked();
  await expect(switchNamed(page, "Saved searches")).toBeEnabled();
  await expect(badgeOf(page, "Saved searches")).toHaveCount(0);
  await expect(savedSearchesButton).toBeVisible();
  expect(await menuItem(app, "savedSearches.toggle")).toStrictEqual({
    label: "Show Saved Searches",
    badge: undefined,
    enabled: true,
  });
  await expect
    .poll(() => menuItem(app, "savedSearch.save"))
    .toStrictEqual({
      label: "Save Current Search",
      badge: undefined,
      enabled: true,
    });
});

test("the free version colors no label, shows Add label color as Pro, keeps the stored colors, and a license colors the open page at once", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const colors = [
    { id: "a", label: "Work", color: "#d93025", textColor: "auto" },
  ];

  await writeState(userDataDir, {
    profiles: [
      {
        id: "home",
        name: "Home",
        tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "gmail",
        labelColors: colors,
      },
    ],
    selectedProfileId: "home",
  });

  const { app, gmail } = await launchFree(launchApp, userDataDir, standIn);

  await showLabel(gmail, "Work");

  const page = await openSettings(app);

  await openProfiles(page);
  await profileRow(page, "Home").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Home");
  await expect(
    page.getByRole("button", { name: "Add label color", exact: true })
  ).toBeDisabled();
  await expect(badgeOf(page, "Add label color")).toBeVisible();
  await expect(page.getByRole("group", { name: "Work" })).toHaveCount(0);
  expect(await labelPart(gmail, "Work", "listChip")).toBe(LABEL_GREY);
  await expect(
    readState<{ profiles: { labelColors?: unknown }[] }>(userDataDir)
  ).resolves.toMatchObject({ profiles: [{ labelColors: colors }] });

  await activate(page);
  // The same document, never reloaded: main sends the colors on the license.
  await expect
    .poll(() => labelPart(gmail, "Work", "listChip"))
    .toBe("rgb(217, 48, 37)");
});

/** Each image's line in the blocker's message once it has settled. */
const expectImages = async (
  gmail: Page,
  outcomes: Partial<Record<BlockerImage, "loaded" | "blocked">>
) => {
  const images = gmail.getByRole("list", { name: "Images" });

  for (const [image, outcome] of Object.entries(outcomes)) {
    // oxlint-disable-next-line no-await-in-loop -- one line at a time reads better on failure
    await expect(
      images.getByText(`${BLOCKER_IMAGES[image as BlockerImage]}: ${outcome}`)
    ).toBeVisible();
  }
};

test("the free version blocks nothing, shows the blocker's switches as Pro rows with their values kept, and a license blocks from the next load", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedOneProfile(userDataDir, standIn);
  await writeSettings(userDataDir, { blockAds: true, blockTrackers: true });

  const settingsBefore = await readStored(userDataDir, SETTINGS_FILE);
  const { app, gmail } = await launchFree(launchApp, userDataDir, standIn);

  // Without the ad, which nothing would stop leaving the machine.
  await gmail.goto(`${standIn.blockerUrl}${BLOCKER_WITHOUT_AD}`);
  await expectImages(gmail, {
    telemetry: "loaded",
    pixel: "loaded",
    logo: "loaded",
  });
  expect(standIn.blockerServed.toSorted()).toStrictEqual([
    "logo",
    "pixel",
    "telemetry",
  ]);

  const page = await openSettings(app);

  await openSection(page, "Privacy & Security");

  for (const label of ["Block ads", "Block trackers"]) {
    // oxlint-disable-next-line no-await-in-loop -- one row after another
    await expect(switchNamed(page, label)).toBeDisabled();
    // oxlint-disable-next-line no-await-in-loop -- one row after another
    await expect(switchNamed(page, label)).not.toBeChecked();
    // oxlint-disable-next-line no-await-in-loop -- one row after another
    await expect(badgeOf(page, label)).toBeVisible();
  }

  await expect(readStored(userDataDir, SETTINGS_FILE)).resolves.toBe(
    settingsBefore
  );

  await activate(page);
  await openSection(page, "Privacy & Security");
  await expect(switchNamed(page, "Block ads")).toBeChecked();
  await expect(switchNamed(page, "Block trackers")).toBeEnabled();
  await expect(badgeOf(page, "Block ads")).toHaveCount(0);
  // With the ad, which a request leaving the machine would fail the test for.
  await gmail.goto(standIn.blockerUrl);
  await expectImages(gmail, {
    ad: "blocked",
    telemetry: "blocked",
    pixel: "blocked",
    logo: "loaded",
  });
});

/** What the suite's link prompt was asked, by each question's link. */
const linkQuestions = (app: ElectronApplication) =>
  app.evaluate(() =>
    (
      (
        Reflect.get(globalThis, "meruTestLinkPrompts") as
          | { asked: { detail: string }[] }
          | undefined
      )?.asked ?? []
    ).map(({ detail }) => detail)
  );

test("the free version opens a page's links without asking, keeps the trusted sites, shows both rows as Pro rows, and a license asks again", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedOneProfile(userDataDir, standIn);
  await writeSettings(userDataDir, {
    confirmLinks: true,
    trustedSites: ["https://example.org", "https://example.net"],
  });

  const settingsBefore = await readStored(userDataDir, SETTINGS_FILE);
  const { app, gmail } = await launchFree(launchApp, userDataDir, standIn);

  await stubSystemBrowser(app);
  await gmail.getByRole("link", { name: "Another site" }).click();
  await expect
    .poll(() => readOpenedExternally(app))
    .toStrictEqual([ELSEWHERE_URL]);
  expect(await linkQuestions(app)).toStrictEqual([]);

  const page = await openSettings(app);

  await openSection(page, "Privacy & Security");
  await expect(switchNamed(page, "Ask before opening links")).toBeDisabled();
  await expect(switchNamed(page, "Ask before opening links")).not.toBeChecked();
  await expect(badgeOf(page, "Ask before opening links")).toBeVisible();
  await expect(badgeOf(page, "Trusted sites")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Manage trusted sites" })
  ).toBeDisabled();
  await expect(
    page.getByText("Links to 2 sites open without asking.")
  ).toBeVisible();
  await expect(
    page.getByText("Turn on Ask before opening links first.")
  ).toHaveCount(0);
  await expect(readStored(userDataDir, SETTINGS_FILE)).resolves.toBe(
    settingsBefore
  );

  await activate(page);
  await openSection(page, "Privacy & Security");
  await expect(switchNamed(page, "Ask before opening links")).toBeChecked();
  await expect(
    page.getByRole("button", { name: "Manage trusted sites" })
  ).toBeEnabled();
  await expect(badgeOf(page, "Trusted sites")).toHaveCount(0);
  await gmail.getByRole("link", { name: "Another site" }).click();
  await expect.poll(() => linkQuestions(app)).toStrictEqual([ELSEWHERE_URL]);
});

test("the free version applies none of the Pro Gmail page settings but the footer's hide, shows them as Pro rows with their values kept, and a license applies them at once", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedOneProfile(userDataDir, standIn);
  await writeSettings(userDataDir, {
    hideInboxFooter: true,
    hidePromoBanner: true,
    hideUpgradeButton: true,
    reverseConversation: true,
  });

  const settingsBefore = await readStored(userDataDir, SETTINGS_FILE);
  const { app, gmail } = await launchFree(launchApp, userDataDir, standIn);
  const promo = gmail.getByText(GMAIL_PARTS.promo);
  const upgrade = gmail.getByRole("link", { name: GMAIL_PARTS.upgrade });
  const footer = gmail.getByRole("link", { name: GMAIL_PARTS.policy });

  await expect(footer).toBeHidden();
  await expect(promo).toBeVisible();
  await expect(upgrade).toBeVisible();

  const page = await openSettings(app);

  await openSection(page, "Gmail");

  for (const label of [
    "Hide promotions",
    "Hide Upgrade button",
    "Extend Gmail's dark theme",
    "Newest message first",
    "Show attachments first",
    "Show trimmed content",
    "Close compose window after sending",
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- one row after another
    await expect(switchNamed(page, label)).toBeDisabled();
    // oxlint-disable-next-line no-await-in-loop -- one row after another
    await expect(switchNamed(page, label)).not.toBeChecked();
    // oxlint-disable-next-line no-await-in-loop -- one row after another
    await expect(badgeOf(page, label)).toBeVisible();
  }

  await expect(switchNamed(page, "Hide inbox footer")).toBeEnabled();
  await expect(switchNamed(page, "Hide inbox footer")).toBeChecked();
  await expect(badgeOf(page, "Hide inbox footer")).toHaveCount(0);
  await expect(readStored(userDataDir, SETTINGS_FILE)).resolves.toBe(
    settingsBefore
  );

  await activate(page);
  // The same document, never reloaded: main pushes the switches as they change.
  await expect(promo).toBeHidden();
  await expect(upgrade).toBeHidden();
  await openSection(page, "Gmail");
  await expect(switchNamed(page, "Newest message first")).toBeChecked();
  await expect(switchNamed(page, "Extend Gmail's dark theme")).toBeEnabled();
  await expect(badgeOf(page, "Hide promotions")).toHaveCount(0);
});

test.describe("shots", () => {
  test.beforeEach(onlyWithShots);

  test("each Settings page and the main window's title bar on the free version, with every gated setting stored on, light and dark", async ({
    launchApp,
    userDataDir,
    standIn,
  }) => {
    await writeState(userDataDir, {
      profiles: [
        {
          id: "home",
          name: "Home",
          tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
          selectedTabId: "gmail",
          savedSearches: [{ id: "a", query: "is:unread" }],
        },
      ],
      selectedProfileId: "home",
      doNotDisturb: DO_NOT_DISTURB,
    });
    await writeSettings(userDataDir, {
      titlebarNewTab: true,
      titlebarUnifiedInbox: true,
      titlebarDoNotDisturb: true,
      quietHours: QUIET_ALL_DAY,
      notificationImportantOnly: true,
      notificationSound: "system",
      verificationCodes: true,
      verificationCodeAfterCopy: "trash",
      reverseConversation: true,
      trustedSites: ["https://example.org", "https://example.net"],
    });

    const { app, shell } = await launchFree(launchApp, userDataDir, standIn);
    const page = await openSettings(app);
    const shoot = async (surface: string, shown?: Locator) => {
      await shown?.scrollIntoViewIfNeeded();

      for (const theme of THEMES) {
        // oxlint-disable-next-line no-await-in-loop -- one theme at a time
        await emulateTheme(app, theme);
        // oxlint-disable-next-line no-await-in-loop -- one after another
        await page.screenshot({ path: shotPath(`free-${surface}`, theme) });
      }
    };
    const pages: [string, string, Locator?][] = [
      [
        "General",
        "settings-general",
        badgeOf(
          page,
          process.platform === "win32"
            ? "Default mail app"
            : "Open email links in Meru"
        ),
      ],
      ["Appearance", "settings-appearance", badgeOf(page, "Unified inbox")],
      [
        process.platform === "darwin" ? "Menu Bar & Dock" : "Tray & Taskbar",
        "settings-menu-bar",
      ],
      ["Notifications", "settings-notifications"],
      [
        "Notifications",
        "settings-notifications-quiet-hours",
        badgeOf(page, "Quiet hours"),
      ],
      ["Gmail", "settings-gmail-page", badgeOf(page, "Hide promotions")],
      ["Gmail", "settings-gmail", badgeOf(page, "Find verification codes")],
      [
        "Privacy & Security",
        "settings-privacy",
        badgeOf(page, "Trusted sites"),
      ],
      ["Meru Pro", "settings-meru-pro"],
    ];

    for (const [section, surface, shown] of pages) {
      // oxlint-disable-next-line no-await-in-loop -- one page after another
      await openSection(page, section);
      // oxlint-disable-next-line no-await-in-loop -- one page after another
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(section);
      // oxlint-disable-next-line no-await-in-loop -- one page after another
      await shoot(surface, shown);
    }

    await openProfiles(page);
    await profileRow(page, "Home").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Home");
    await shoot(
      "settings-profile-page",
      badgeOf(page, "Manage saved searches")
    );

    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop -- one theme at a time
      await emulateTheme(app, theme);
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await shootWindow(app, shell, shotPath("free-titlebar", theme));
    }
  });
});
