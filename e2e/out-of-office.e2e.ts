import { writeFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication, Page } from "@playwright/test";

import type { GmailHealth } from "#contract/gmail.ts";
import { DAY } from "#core/entitlement.ts";

import {
  NO_TRIAL,
  SHELL_URL,
  expect,
  findPage,
  shownViews,
  test,
  writeSettings,
  writeState,
} from "./lib/app.ts";
import {
  gmailOf,
  launchWithMail,
  openSection,
  openSettings,
  switchNamed,
} from "./lib/settings.ts";
import {
  THEMES,
  emulateTheme,
  onlyWithShots,
  shootWindow,
  shotPath,
} from "./lib/shots.ts";
import { OUT_OF_OFFICE_BANNER, showOutOfOffice } from "./lib/stand-in.ts";
import type { StandIn } from "./lib/stand-in.ts";

const BUTTON = "Open Gmail settings to turn off out of office";
const ROW = "Hide out-of-office banner";

const button = (shell: Page) =>
  shell
    .getByRole("banner", { name: "Title bar" })
    .getByRole("button", { name: BUTTON });

const setSetting = (app: ElectronApplication, value: boolean) =>
  app.evaluate(async (_electron, on) => {
    const settings = Reflect.get(globalThis, "meruTestSettings") as {
      set: (key: string, value: unknown) => Promise<void>;
    };

    await settings.set("hideOutOfOfficeBanner", on);
  }, value);

/** The hooks of the last health report the suite's build captured. */
const lastHooks = (app: ElectronApplication) =>
  app.evaluate(
    () =>
      (
        Reflect.get(globalThis, "meruTestGmailPage") as {
          health: GmailHealth[];
        }
      ).health.at(-1)?.hooks
  );

/** Activates a license from Settings' Meru Pro page, as a person would. */
const activate = async (page: Page) => {
  await openSection(page, "Meru Pro");
  await page.getByRole("button", { name: "Enter license key…" }).click();
  await page
    .getByRole("textbox", { name: "License key" })
    .fill("MERU-TEST-AAAA-BBBB-CCCC-7Q2K");
  await page.getByRole("button", { name: "Activate" }).click();
  await expect(
    page.getByRole("button", { name: "Change license key" })
  ).toBeVisible();
};

/**
 * Moves within the page, as Gmail does between views, after which the page
 * reads the banner again.
 */
const moveTo = (view: Page, hash: string) =>
  view.evaluate((next) => {
    location.hash = next;
  }, hash);

/** Personal alone, with Gmail and Calendar, Calendar in front. */
const seed = (userDataDir: string, standIn: StandIn) =>
  writeState(userDataDir, {
    profiles: [
      {
        id: "personal",
        name: "Personal",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          { id: "c1", app: "calendar", url: standIn.calendarUrl, title: "" },
        ],
        selectedTabId: "c1",
      },
    ],
    selectedProfileId: "personal",
  });

/** Longer than a profile button's 160px holds, so the button cuts it short. */
const LONG_NAME = "Personal mail of a made-up person";

const profileButton = (shell: Page, name: string) =>
  shell
    .getByRole("group", { name: "Profiles" })
    .getByRole("button", { name, exact: true });

/**
 * A long-named profile, with three unread, and Work, with none, each signed in to the
 * stand-in's feed under a made-up address.
 */
const launchTwo = (
  launchApp: () => Promise<ElectronApplication>,
  userDataDir: string,
  standIn: StandIn
) =>
  launchWithMail(launchApp, userDataDir, standIn, [
    {
      id: "personal",
      name: LONG_NAME,
      feed: { unreadCount: 3, address: "personal@example.org" },
    },
    {
      id: "work",
      name: "Work",
      feed: { unreadCount: 0, address: "work@example.org" },
    },
  ]);

test("with one profile, hides Gmail's out-of-office banner while its setting is on, at once, and shows the title bar's button only while the profile is out of office with its banner hidden", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn);

  const app = await launchApp();
  const shell = await findPage(app, SHELL_URL);
  const gmail = await gmailOf(app, standIn, "personal");
  const banner = gmail.getByText(OUT_OF_OFFICE_BANNER);

  await showOutOfOffice(gmail, true);
  await moveTo(gmail, "#inbox/1");
  await expect(banner).toBeVisible();
  // Out of office, but the banner is in view, so nothing stands for it.
  await expect(button(shell)).toHaveCount(0);

  await setSetting(app, true);
  await expect(banner).toBeHidden();
  await expect(button(shell)).toBeVisible();

  // Gmail takes the banner away as the reply is turned off.
  await showOutOfOffice(gmail, false);
  await moveTo(gmail, "#inbox");
  await expect(button(shell)).toHaveCount(0);

  await showOutOfOffice(gmail, true);
  await moveTo(gmail, "#inbox/1");
  await expect(button(shell)).toBeVisible();
  await setSetting(app, false);
  await expect(banner).toBeVisible();
  await expect(button(shell)).toHaveCount(0);
});

test("with two profiles, the out-of-office one's button carries the mark and says so beside its unread count, the other's does not, and no button stands apart, whether the banner is hidden or not", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell } = await launchTwo(launchApp, userDataDir, standIn);
  const gmail = await gmailOf(app, standIn, "personal");
  const marked = profileButton(
    shell,
    `${LONG_NAME}, out of office, 3 unread messages`
  );
  // Every part of the button but its name, which is cut short, shows whole.
  const unclipped = () =>
    marked.evaluate((element) => {
      const outer = element.getBoundingClientRect();
      const name = element.querySelector(":scope > span.truncate");

      return [...element.children].every((child) => {
        const inner = child.getBoundingClientRect();

        return (
          inner.left >= outer.left &&
          inner.right <= outer.right &&
          (child !== name || name.scrollWidth > name.clientWidth)
        );
      });
    });

  await expect(
    profileButton(shell, `${LONG_NAME}, 3 unread messages`)
  ).toBeVisible();
  await showOutOfOffice(gmail, true);
  await moveTo(gmail, "#inbox/1");
  await expect(marked).toBeVisible();
  await expect(profileButton(shell, "Work")).toBeVisible();
  await expect(button(shell)).toHaveCount(0);
  await expect.poll(unclipped).toBe(true);

  await setSetting(app, true);
  await expect(gmail.getByText(OUT_OF_OFFICE_BANNER)).toBeHidden();
  await expect(marked).toBeVisible();
  await expect(button(shell)).toHaveCount(0);

  // The mark follows the profile, not the one in view.
  await profileButton(shell, "Work").click();
  await expect(marked).toBeVisible();
  await expect(button(shell)).toHaveCount(0);

  await showOutOfOffice(gmail, false);
  await moveTo(gmail, "#inbox");
  await expect(
    profileButton(shell, `${LONG_NAME}, 3 unread messages`)
  ).toBeVisible();
});

test("the out-of-office button takes the profile's Gmail tab to its General settings", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn);
  await writeSettings(userDataDir, { hideOutOfOfficeBanner: true });

  const app = await launchApp();
  const shell = await findPage(app, SHELL_URL);
  const gmail = await gmailOf(app, standIn, "personal");

  await showOutOfOffice(gmail, true);
  await moveTo(gmail, "#inbox/1");
  await expect(gmail.getByText(OUT_OF_OFFICE_BANNER)).toBeHidden();
  await button(shell).click();

  await expect
    .poll(() => shownViews(app))
    .toStrictEqual([
      { url: `${standIn.url}#settings/general`, partition: "persist:personal" },
    ]);
});

test("the free version shows the setting as a Pro row, leaves the banner in view and shows no button though main heard the banner, and a license shows the button on the same document", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "personal",
        name: "Personal",
        tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "personal",
  });
  await writeSettings(userDataDir, { hideOutOfOfficeBanner: true });
  // A trial the stand-in remembers as ended, so the run is free.
  await writeFile(
    path.join(userDataDir, "entitlement-stub.json"),
    JSON.stringify({ trialStartedAt: Date.now() - 15 * DAY, licenses: {} })
  );

  const app = await launchApp(NO_TRIAL);
  const shell = await findPage(app, SHELL_URL);
  const gmail = await findPage(app, standIn.url);

  await showOutOfOffice(gmail, true);
  await moveTo(gmail, "#inbox/1");
  // The page sends the banner's word in the same check as the report, and
  // before it, so main has heard it once the report reads the banner.
  await expect
    .poll(() => lastHooks(app))
    .toMatchObject({ outOfOffice: "matched" });
  await expect(gmail.getByText(OUT_OF_OFFICE_BANNER)).toBeVisible();

  const page = await openSettings(app);

  await openSection(page, "Gmail");
  await expect(switchNamed(page, ROW)).toBeDisabled();
  await expect(switchNamed(page, ROW)).not.toBeChecked();
  await expect(
    page.getByRole("button", { name: `Meru Pro ${ROW}`, exact: true })
  ).toBeVisible();
  await expect(button(shell)).toHaveCount(0);

  await activate(page);
  await expect(gmail.getByText(OUT_OF_OFFICE_BANNER)).toBeHidden();
  await expect(button(shell)).toBeVisible();
});

test.describe("shots", () => {
  test.beforeEach(onlyWithShots);

  test("the title bar with the out-of-office button, light and dark", async ({
    launchApp,
    userDataDir,
    standIn,
  }) => {
    await seed(userDataDir, standIn);
    await writeSettings(userDataDir, { hideOutOfOfficeBanner: true });

    const app = await launchApp();
    const shell = await findPage(app, SHELL_URL);
    const gmail = await gmailOf(app, standIn, "personal");

    await showOutOfOffice(gmail, true);
    await moveTo(gmail, "#inbox/1");
    await expect(button(shell)).toBeVisible();

    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop -- one scheme at a time
      await emulateTheme(app, theme);
      // oxlint-disable-next-line no-await-in-loop -- one scheme at a time
      await shootWindow(app, shell, shotPath("titlebar-out-of-office", theme));
    }
  });

  test("the title bar with two profiles, one out of office, light and dark", async ({
    launchApp,
    userDataDir,
    standIn,
  }) => {
    await writeSettings(userDataDir, { hideOutOfOfficeBanner: true });

    const { app, shell } = await launchTwo(launchApp, userDataDir, standIn);
    const gmail = await gmailOf(app, standIn, "personal");

    await showOutOfOffice(gmail, true);
    await moveTo(gmail, "#inbox/1");
    await expect(
      profileButton(shell, `${LONG_NAME}, out of office, 3 unread messages`)
    ).toBeVisible();

    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop -- one scheme at a time
      await emulateTheme(app, theme);
      // oxlint-disable-next-line no-await-in-loop -- one scheme at a time
      await shootWindow(
        app,
        shell,
        shotPath("titlebar-profiles-out-of-office", theme)
      );
    }
  });
});
