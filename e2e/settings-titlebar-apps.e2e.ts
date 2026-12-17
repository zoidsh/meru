// The Google app buttons card on a profile's page in Settings, and the
// Display and Placement rows on the Appearance page.
import { readFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication, Page } from "@playwright/test";

import { expect, readState, test, writeState } from "./lib/app.ts";
import {
  openProfiles,
  openSection,
  openSettings,
  profileRow,
} from "./lib/settings.ts";
import type { StandIn } from "./lib/stand-in.ts";

/**
 * Home with Drive, Gmail, v3's Chat, Calendar and Drive again stored, and
 * Work with none.
 */
const seed = (userDataDir: string, standIn: StandIn) =>
  writeState(userDataDir, {
    profiles: [
      {
        id: "home",
        name: "Home",
        tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "gmail",
        titlebarApps: ["drive", "gmail", "wave", "calendar", "drive"],
      },
      {
        id: "work",
        name: "Work",
        tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "home",
  });

/** The apps a list can show, in the order the card offers them. */
const OFFERED = [
  ["admin", "Admin"],
  ["ads", "Ads"],
  ["analytics", "Analytics"],
  ["appsScript", "Apps Script"],
  ["calendar", "Calendar"],
  ["chat", "Chat"],
  ["classroom", "Classroom"],
  ["contacts", "Contacts"],
  ["docs", "Docs"],
  ["drive", "Drive"],
  ["forms", "Forms"],
  ["gemini", "Gemini"],
  ["notebook", "Gemini Notebook"],
  ["groups", "Groups"],
  ["keep", "Keep"],
  ["meet", "Meet"],
  ["photos", "Photos"],
  ["searchConsole", "Search Console"],
  ["sheets", "Sheets"],
  ["sites", "Sites"],
  ["slides", "Slides"],
  ["tasks", "Tasks"],
  ["vids", "Vids"],
  ["voice", "Voice"],
] as const;

const OFFERED_NAMES = OFFERED.map(([, name]) => name);

const openProfile = async (app: ElectronApplication, name: string) => {
  const page = await openSettings(app);

  await openProfiles(page);
  await profileRow(page, name).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);

  return page;
};

const card = (page: Page) =>
  page.getByRole("group", { name: "Google app buttons", exact: true });

const rows = (page: Page) =>
  card(page)
    .getByRole("list", { name: "Google app buttons", exact: true })
    .getByRole("listitem");

const button = (page: Page, name: string) =>
  card(page).getByRole("button", { name, exact: true });

const stored = async (userDataDir: string) => {
  const { profiles } = await readState<{
    profiles: { titlebarApps?: unknown }[];
  }>(userDataDir);

  return profiles.map((profile) => profile.titlebarApps);
};

const readSettings = async (userDataDir: string) =>
  JSON.parse(
    await readFile(path.join(userDataDir, "settings.json"), "utf-8")
  ) as Record<string, unknown>;

test("a profile's card lists its Google apps in order, adds, moves and removes them, keeping Gmail and ids it does not know where they are stored, and focus follows each", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn);

  const app = await launchApp();
  const page = await openProfile(app, "Home");

  await expect(rows(page)).toHaveText(["Drive", "Calendar"]);
  await expect(card(page).getByText("Drag to reorder.")).toBeVisible();
  await expect(button(page, "Move Drive")).toHaveAccessibleDescription(
    "Drag to reorder."
  );
  await expect(
    card(page).getByRole("heading", { name: "Add a Google app" })
  ).toBeVisible();
  await expect(card(page).getByRole("button", { name: /^Add /u })).toHaveText(
    OFFERED_NAMES.filter((name) => name !== "Drive" && name !== "Calendar")
  );

  await button(page, "Add Docs").click();

  await expect(rows(page)).toHaveText(["Drive", "Calendar", "Docs"]);
  await expect(button(page, "Add Forms")).toBeFocused();
  await expect
    .poll(() => stored(userDataDir))
    .toStrictEqual([
      ["drive", "gmail", "wave", "calendar", "drive", "docs"],
      undefined,
    ]);

  const handle = button(page, "Move Docs");

  await handle.focus();
  await handle.press("ArrowUp");

  await expect(rows(page)).toHaveText(["Drive", "Docs", "Calendar"]);
  await expect(page.getByRole("status")).toHaveText("Docs is now 2 of 3.");
  await expect(handle).toBeFocused();
  await expect
    .poll(() => stored(userDataDir))
    .toStrictEqual([
      ["drive", "gmail", "wave", "docs", "drive", "calendar"],
      undefined,
    ]);

  await button(page, "Remove Drive").click();

  await expect(rows(page)).toHaveText(["Docs", "Calendar"]);
  await expect(button(page, "Remove Docs")).toBeFocused();
  await expect
    .poll(() => stored(userDataDir))
    .toStrictEqual([["gmail", "wave", "docs", "calendar"], undefined]);

  await button(page, "Remove Calendar").click();

  await expect(button(page, "Remove Docs")).toBeFocused();
  await expect(card(page).getByRole("button", { name: /^Move /u })).toHaveCount(
    0
  );
  await expect(card(page).getByText("Drag to reorder.")).toHaveCount(0);

  await button(page, "Remove Docs").click();

  await expect(
    card(page).getByText("You haven't added any Google apps yet.")
  ).toBeVisible();
  await expect(button(page, "Add Admin")).toBeFocused();

  for (const name of OFFERED_NAMES.slice(0, -1)) {
    // oxlint-disable-next-line no-await-in-loop -- one add after another
    await button(page, `Add ${name}`).click();
  }

  await button(page, "Add Voice").click();

  await expect(button(page, "Remove Voice")).toBeFocused();
  await expect(rows(page)).toHaveText(OFFERED_NAMES);
  await expect(
    card(page).getByRole("heading", { name: "Add a Google app" })
  ).toHaveCount(0);
  await expect
    .poll(() => stored(userDataDir))
    .toStrictEqual([
      ["gmail", "wave", ...OFFERED.map(([appId]) => appId)],
      undefined,
    ]);

  await page.getByRole("button", { name: "Back" }).click();
  await profileRow(page, "Work").click();
  await expect(rows(page)).toHaveCount(0);
  await expect(
    card(page).getByText("You haven't added any Google apps yet.")
  ).toBeVisible();
});

test("Display and Placement sit on the Appearance page after Title bar buttons, Auto at first, and write the choice", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn);

  const app = await launchApp();
  const page = await openSettings(app);

  await openSection(page, "Appearance");

  const group = page.getByRole("group", {
    name: "Google app buttons",
    exact: true,
  });
  const titlebarButtons = await page
    .getByRole("group", { name: "Title bar buttons", exact: true })
    .boundingBox();
  const own = await group.boundingBox();

  expect(
    titlebarButtons &&
      own &&
      titlebarButtons.y + titlebarButtons.height <= own.y
  ).toBe(true);
  const display = group.getByRole("combobox", { name: "Display" });
  const placement = group.getByRole("combobox", { name: "Placement" });

  await expect(display).toContainText("Auto");
  await expect(display).toHaveAccessibleDescription(
    "Auto shows up to three Google apps as their own buttons and puts more behind one button."
  );
  await expect(placement).toContainText("Auto");

  await display.click();
  await expect(page.getByRole("option")).toHaveText([
    "Auto",
    "Collapsed",
    "Expanded",
  ]);
  await page.getByRole("option", { name: "Expanded" }).click();
  await placement.click();
  await expect(page.getByRole("option")).toHaveText([
    "Auto",
    "Sidebar",
    "Title bar",
  ]);
  await page.getByRole("option", { name: "Sidebar" }).click();

  await expect(display).toContainText("Expanded");
  await expect(placement).toContainText("Sidebar");
  await expect
    .poll(async () => {
      const settings = await readSettings(userDataDir);

      return [settings.titlebarAppsDisplay, settings.titlebarAppsPlacement];
    })
    .toStrictEqual(["expanded", "sidebar"]);
});
