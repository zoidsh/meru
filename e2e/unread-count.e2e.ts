import type { ElectronApplication, Page } from "@playwright/test";
import { delay } from "es-toolkit";

import {
  clickMenuItem,
  expect,
  findOverlayDocument,
  findPage,
  test,
  writeSettings,
  writeState,
} from "./lib/app.ts";
import { pollAll, profileTab } from "./lib/settings.ts";
import type { StandIn } from "./lib/stand-in.ts";
import {
  CALENDAR_TITLE,
  STAND_IN_TITLE,
  setInboxCount,
  signIn,
} from "./lib/stand-in.ts";

const isMacOS = process.platform === "darwin";

/** Home's Gmail page, told from Work's by the account its session signed in as. */
const homeGmail = async (app: ElectronApplication, standIn: StandIn) => {
  let found: Page | undefined;

  await expect
    .poll(async () => {
      const pages = app
        .windows()
        .filter((page) => !page.isClosed() && page.url() === standIn.url);
      const accounts = await Promise.all(
        pages.map((page) =>
          page.evaluate(() => document.cookie).catch(() => "")
        )
      );

      found = pages[accounts.findIndex((cookie) => cookie.includes("p0"))];

      return found !== undefined;
    })
    .toBe(true);

  await found?.waitForLoadState("load");

  return found as Page;
};

/** The captured tray's title and menu, as `e2e/tray.e2e.ts` reads them. */
const readTray = (app: ElectronApplication) =>
  app.evaluate(() => {
    const tray = Reflect.get(globalThis, "meruTestTray") as {
      title: string;
      menu: { label?: string }[];
      rightClick: () => void;
    };

    if (process.platform !== "linux") {
      tray.rightClick();
    }

    return {
      title: tray.title,
      menu: tray.menu.flatMap((item) => (item.label ? [item.label] : [])),
    };
  });

const readBadgeCount = (app: ElectronApplication) =>
  app.evaluate(
    () =>
      (
        Reflect.get(globalThis, "meruTestBadge") as
          | { count: number }
          | undefined
      )?.count
  );

/** Sets an app value as a settings page would, its listeners told. */
const setSetting = (app: ElectronApplication, key: string, value: unknown) =>
  app.evaluate(
    async (_electron, change) => {
      await (
        Reflect.get(globalThis, "meruTestSettings") as {
          set: (key: string, value: unknown) => Promise<void>;
        }
      ).set(change.key, change.value);
    },
    { key, value }
  );

const setAppSection = (app: ElectronApplication, section: string) =>
  setSetting(app, "unreadCountSection", section);

/**
 * Records every name Home's button takes from now on, so a count shown for
 * a moment is caught.
 */
const recordHomeNames = (shell: Page) =>
  shell.evaluate(() => {
    const names: string[] = [];
    const note = () => {
      const name =
        document
          .querySelector('[data-profile-id="p0"]')
          ?.getAttribute("aria-label") ?? "";

      if (names.at(-1) !== name) {
        names.push(name);
      }
    };

    note();
    new MutationObserver(note).observe(document.body, {
      attributes: true,
      childList: true,
      subtree: true,
    });
    Reflect.set(globalThis, "homeNames", names);
  });

const readHomeNames = (shell: Page) =>
  shell.evaluate(() => Reflect.get(globalThis, "homeNames") as string[]);

test("shows the first section's count from Gmail's page under First section only, at once, through a reload, and the feed's while the page sleeps or shows one count, the unified inbox keeping the feed's", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      { id: "p0", name: "Home" },
      { id: "p1", name: "Work" },
    ],
    selectedProfileId: "p0",
  });
  await writeSettings(userDataDir, {
    tray: true,
    profiles: { p1: { unreadCountSection: "inbox" } },
  });
  standIn.setInboxCount("1 : 2");
  standIn.setFeed("persist:p0", { unreadCount: 2 });
  standIn.setFeed("persist:p1", { unreadCount: 5 });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const home = profileTab(shell, "Home");
  const work = profileTab(shell, "Work");

  await signIn(app, standIn, "p0");
  await signIn(app, standIn, "p1");
  await pollAll(app);

  let gmail = await homeGmail(app, standIn);

  await expect(gmail.getByText("1 : 2", { exact: true })).toBeVisible();
  await expect(home).toHaveAccessibleName("Home, 2 unread messages");
  await expect(work).toHaveAccessibleName("Work, 5 unread messages");

  await setAppSection(app, "firstSection");

  await expect(home).toHaveAccessibleName("Home, 1 unread message");
  // Work's own Inbox only wins over the app's choice.
  await expect(work).toHaveAccessibleName("Work, 5 unread messages");
  await expect.poll(() => readBadgeCount(app)).toBe(6);
  await expect
    .poll(() => readTray(app))
    .toMatchObject({
      title: isMacOS ? "6" : "",
      menu: expect.arrayContaining(["Home (1)", "Work (5)"]),
    });

  // The page changes, and the count follows with no poll.
  standIn.setInboxCount("3 : 4");
  await setInboxCount(gmail, "3 : 4");
  await expect(home).toHaveAccessibleName("Home, 3 unread messages");
  await pollAll(app);
  await expect(home).toHaveAccessibleName("Home, 3 unread messages");

  // The unified inbox keeps the feed's count.
  const overlay = await findOverlayDocument(app);

  await shell
    .getByRole("button", { name: "Unified inbox", exact: true })
    .click();
  await expect(
    overlay.getByText("Home: the newest 1 of 2 unread")
  ).toBeVisible();
  await clickMenuItem(app, "inbox.toggle");

  // A reload never shows the feed's count, not even for a moment.
  await recordHomeNames(shell);
  await clickMenuItem(app, "tab.reload");
  gmail = await homeGmail(app, standIn);
  await expect(gmail.getByText("3 : 4", { exact: true })).toBeVisible();
  await pollAll(app);
  // Past the new document's first check, which reports its count.
  await delay(2500);
  expect(await readHomeNames(shell)).toStrictEqual(["Home, 3 unread messages"]);

  // Asleep, the page shows nothing, so the feed's count is shown.
  await clickMenuItem(app, "tab.sleep");
  await expect(home).toHaveAccessibleName("Home, 2 unread messages");
  await clickMenuItem(app, "tab.sleep");
  await expect(home).toHaveAccessibleName("Home, 3 unread messages");

  // One count beside Inbox is the feed's.
  gmail = await homeGmail(app, standIn);
  await setInboxCount(gmail, "4");
  await expect(home).toHaveAccessibleName("Home, 2 unread messages");
  await expect.poll(() => readBadgeCount(app)).toBe(7);
});

test("Show unread badges off takes every count off the profile buttons, Gmail's tile, the tray and the badge at once, and on brings them back, the unified inbox keeping its count", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p0",
        name: "Home",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          {
            id: "calendar",
            app: "calendar",
            url: standIn.calendarUrl,
            title: CALENDAR_TITLE,
          },
        ],
        selectedTabId: "gmail",
      },
      { id: "p1", name: "Work" },
    ],
    selectedProfileId: "p0",
  });
  await writeSettings(userDataDir, { tray: true });
  standIn.setFeed("persist:p0", { unreadCount: 2 });
  standIn.setFeed("persist:p1", { unreadCount: 5 });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const home = profileTab(shell, "Home");
  const work = profileTab(shell, "Work");
  const gmailTile = shell
    .getByRole("tablist", { name: "Tabs" })
    .getByRole("tab", { name: STAND_IN_TITLE, exact: true });

  await signIn(app, standIn, "p0");
  await signIn(app, standIn, "p1");
  await pollAll(app);

  const shown = async () => {
    await expect(home).toHaveAccessibleName("Home, 2 unread messages");
    await expect(home).toHaveText("Home2");
    await expect(work).toHaveAccessibleName("Work, 5 unread messages");
    await expect(gmailTile).toHaveText(`${STAND_IN_TITLE}2`);
    await expect.poll(() => readBadgeCount(app)).toBe(7);
    await expect
      .poll(() => readTray(app))
      .toMatchObject({
        title: isMacOS ? "7" : "",
        menu: expect.arrayContaining(["Home (2)", "Work (5)"]),
      });
  };

  await shown();

  await setSetting(app, "unreadBadges", false);

  await expect(home).toHaveAccessibleName("Home");
  await expect(home).toHaveText("Home");
  await expect(work).toHaveAccessibleName("Work");
  await expect(gmailTile).toHaveText(STAND_IN_TITLE);
  await expect.poll(() => readBadgeCount(app)).toBeUndefined();
  await expect
    .poll(() => readTray(app))
    .toMatchObject({
      title: "",
      menu: expect.arrayContaining(["Home", "Work"]),
    });

  // A poll while off shows nothing either, and the unified inbox still lists the mail.
  await pollAll(app);
  await expect(home).toHaveAccessibleName("Home");

  const overlay = await findOverlayDocument(app);

  await shell
    .getByRole("button", { name: "Unified inbox", exact: true })
    .click();
  await expect(
    overlay.getByText("Home: the newest 1 of 2 unread")
  ).toBeVisible();
  await clickMenuItem(app, "inbox.toggle");

  await setSetting(app, "unreadBadges", true);
  await shown();
});

test("Show Gmail unread badge shows Gmail's tile count always, only while another tab is active, or never, and none while Show unread badges is off", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p0",
        name: "Home",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          {
            id: "calendar",
            app: "calendar",
            url: standIn.calendarUrl,
            title: CALENDAR_TITLE,
          },
        ],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "p0",
  });
  standIn.setFeed("persist:p0", { unreadCount: 2 });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const tabList = shell.getByRole("tablist", { name: "Tabs" });
  const gmailTile = tabList.getByRole("tab", {
    name: STAND_IN_TITLE,
    exact: true,
  });
  const calendar = tabList.getByRole("tab", {
    name: CALENDAR_TITLE,
    exact: true,
  });

  await signIn(app, standIn, "p0");
  await pollAll(app);

  for (const [choice, gmailActive, otherActive] of [
    ["always", true, true],
    ["whenInactive", false, true],
    ["never", false, false],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one choice after another
    await setSetting(app, "gmailUnreadBadge", choice);
    // oxlint-disable-next-line no-await-in-loop -- one choice after another
    await gmailTile.click();
    // oxlint-disable-next-line no-await-in-loop -- one choice after another
    await expect(gmailTile).toHaveAttribute("aria-selected", "true");
    // oxlint-disable-next-line no-await-in-loop -- one choice after another
    await expect(gmailTile).toHaveText(
      gmailActive ? `${STAND_IN_TITLE}2` : STAND_IN_TITLE
    );
    // oxlint-disable-next-line no-await-in-loop -- one choice after another
    await calendar.click();
    // oxlint-disable-next-line no-await-in-loop -- one choice after another
    await expect(calendar).toHaveAttribute("aria-selected", "true");
    // oxlint-disable-next-line no-await-in-loop -- one choice after another
    await expect(gmailTile).toHaveText(
      otherActive ? `${STAND_IN_TITLE}2` : STAND_IN_TITLE
    );
  }

  // Unread badges off wins over Always.
  await setSetting(app, "gmailUnreadBadge", "always");
  await expect(gmailTile).toHaveText(`${STAND_IN_TITLE}2`);
  await setSetting(app, "unreadBadges", false);
  await expect(gmailTile).toHaveText(STAND_IN_TITLE);
});
