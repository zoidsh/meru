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
import { setInboxCount, signIn } from "./lib/stand-in.ts";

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

const setAppSection = (app: ElectronApplication, section: string) =>
  app.evaluate(async (_electron, value) => {
    await (
      Reflect.get(globalThis, "meruTestSettings") as {
        set: (key: string, value: unknown) => Promise<void>;
      }
    ).set("unreadCountSection", value);
  }, section);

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
