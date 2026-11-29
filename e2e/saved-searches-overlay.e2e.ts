import type { ElectronApplication, Page } from "@playwright/test";

import {
  clickMenuItem,
  expect,
  findOverlayDocument,
  findPage,
  readMenuItem,
  test,
  writeState,
} from "./lib/app.ts";
import { KEYS, pressInPage } from "./lib/keys.ts";
import {
  THEMES,
  emulateTheme,
  onlyWithShots,
  shootWindow,
  shotPath,
} from "./lib/shots.ts";
import type { StandIn } from "./lib/stand-in.ts";

const SEARCHES = [
  { id: "s1", query: "is:unread" },
  {
    id: "s2",
    query: 'subject:"out of office" & c++',
    label: "Out of office",
  },
  { id: "s3", query: "from:build-bot has:attachment", label: "Build results" },
];

/** One profile with Gmail selected and a Calendar tab after it. */
const seed = (
  userDataDir: string,
  standIn: StandIn,
  savedSearches: object[] = SEARCHES
) =>
  writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          { id: "c1", app: "calendar", url: standIn.calendarUrl, title: "" },
        ],
        selectedTabId: "gmail",
        savedSearches,
      },
    ],
    selectedProfileId: "p",
  });

/** As `overlay.e2e.ts`: whether the page holds Chromium's keyboard focus. */
const followRealFocus = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page);

  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });

  return () => page.evaluate(() => document.hasFocus());
};

const titlebarButton = (shell: Page) =>
  shell
    .getByRole("banner", { name: "Title bar" })
    .getByRole("button", { name: "Saved searches", exact: true });

const card = (overlay: Page) =>
  overlay.getByRole("dialog", { name: "Saved searches" });

const field = (overlay: Page) =>
  overlay.getByRole("combobox", { name: "Saved searches" });

const toggle = (app: ElectronApplication) =>
  clickMenuItem(app, "savedSearches.toggle");

/** Marks the page's document, so a reload, which makes a new one, shows. */
const markDocument = (view: Page) =>
  view.evaluate(() => {
    Reflect.set(window, "meruTestMark", true);
  });

const isSameDocument = (view: Page) =>
  view.evaluate(() => Reflect.get(window, "meruTestMark") === true);

test("the title bar's Saved searches, only over Gmail, lists the profile's searches with the field focused, filters them as typed, runs the one the arrows or the filter reach with Enter in Gmail, as its menu item does, and closes on a press beside it or Escape", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seed(userDataDir, standIn);

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const gmail = await findPage(app, standIn.url);
  const overlay = await findOverlayDocument(app);
  const overlayHasFocus = await followRealFocus(overlay);
  const gmailHasFocus = await followRealFocus(gmail);
  const button = titlebarButton(shell);
  const options = overlay.getByRole("option");

  await expect(button).toHaveAttribute(
    "title",
    /^Saved searches \((?:⌃⇧S|Ctrl\+Shift\+\/)\)$/u
  );
  await expect(button).toHaveAttribute("aria-pressed", "false");

  await button.click();
  await expect(card(overlay)).toBeVisible();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(field(overlay)).toBeFocused();
  await expect.poll(overlayHasFocus).toBeTruthy();
  await expect(field(overlay)).toHaveAttribute(
    "placeholder",
    "Search saved searches"
  );
  await expect(options).toHaveText([
    "is:unread",
    `Out of office${SEARCHES[1]?.query ?? ""}`,
    `Build results${SEARCHES[2]?.query ?? ""}`,
  ]);

  await field(overlay).fill("zz");
  await expect(overlay.getByText("No saved searches found.")).toBeVisible();
  await expect(options).toHaveCount(0);

  await field(overlay).fill("BUILD");
  await expect(options).toHaveCount(1);
  await markDocument(gmail);
  await field(overlay).press("Enter");

  await expect(card(overlay)).toHaveCount(0);
  await expect
    .poll(() => gmail.evaluate(() => location.hash))
    .toBe("#search/from%3Abuild-bot%20has%3Aattachment");
  expect(await isSameDocument(gmail)).toBeTruthy();
  await expect.poll(gmailHasFocus).toBeTruthy();
  await expect(button).toHaveAttribute("aria-pressed", "false");

  // The arrows move through the rows, and Enter runs the one they reach.
  await button.click();
  await expect(field(overlay)).toHaveValue("");
  // Home first, since the pointer resting over the card may have
  // highlighted a row, as on Windows and Linux.
  await field(overlay).press("Home");
  await expect(overlay.getByRole("option", { selected: true })).toHaveText(
    "is:unread"
  );
  await field(overlay).press("ArrowDown");
  await field(overlay).press("Enter");
  await expect(card(overlay)).toHaveCount(0);
  await expect
    .poll(() => gmail.evaluate(() => location.hash))
    .toBe("#search/subject%3A%22out%20of%20office%22%20%26%20c%2B%2B");
  expect(await isSameDocument(gmail)).toBeTruthy();

  // A second click closes it, as do a press beside the card and Escape,
  // which give the focus back to Gmail.
  await button.click();
  await expect(card(overlay)).toBeVisible();
  await button.click();
  await expect(card(overlay)).toHaveCount(0);
  await button.click();
  await expect(field(overlay)).toBeFocused();
  await overlay.mouse.click(16, 300);
  await expect(card(overlay)).toHaveCount(0);
  await expect.poll(gmailHasFocus).toBeTruthy();
  await button.click();
  await expect(field(overlay)).toBeFocused();
  await overlay.keyboard.press("Escape");
  await expect(card(overlay)).toHaveCount(0);
  await expect.poll(gmailHasFocus).toBeTruthy();

  // Its key in Gmail opens it; a second press lands in the overlay's
  // document, which only the menu's accelerator hears.
  await pressInPage(app, standIn.url, KEYS.savedSearches);
  await expect(field(overlay)).toBeFocused();
  await toggle(app);
  await expect(card(overlay)).toHaveCount(0);

  await clickMenuItem(app, "tab.next");
  await findPage(app, standIn.calendarUrl);
  await expect(button).toHaveCount(0);
  await expect
    .poll(() => readMenuItem(app, "savedSearches.toggle"))
    .toMatchObject({ label: "Show Saved Searches", enabled: false });

  await clickMenuItem(app, "tab.previous");
  await expect(button).toBeVisible();
  await expect
    .poll(() => readMenuItem(app, "savedSearches.toggle"))
    .toMatchObject({ enabled: true });
});

test("with no saved searches it says how to save one, its field off and its list focused", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seed(userDataDir, standIn, []);

  const app = await launchApp();

  await findPage(app, standIn.url);

  const overlay = await findOverlayDocument(app);
  const list = overlay.getByRole("listbox", { name: "Saved searches" });

  await toggle(app);
  await expect(card(overlay)).toBeVisible();
  await expect(overlay.getByText("No saved searches yet")).toBeVisible();
  await expect(list).toBeFocused();
  await expect(list).toHaveAccessibleDescription(
    "No saved searches yet Save a search from the Mail menu to run it from here."
  );
  await expect(field(overlay)).toBeDisabled();
  await expect(overlay.getByRole("option")).toHaveCount(0);

  await overlay.keyboard.press("Escape");
  await expect(card(overlay)).toHaveCount(0);
});

test.describe("shots", () => {
  test.beforeEach(onlyWithShots);

  test("Saved searches with its searches and with none, light and dark", async ({
    launchApp,
    standIn,
    userDataDir,
  }) => {
    for (const [surface, searches] of [
      ["saved-searches", SEARCHES],
      ["saved-searches-empty", []],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one launch at a time
      await seed(userDataDir, standIn, [...searches]);

      // oxlint-disable-next-line no-await-in-loop -- one launch at a time
      const app = await launchApp();
      // oxlint-disable-next-line no-await-in-loop -- one launch at a time
      const shell = await findPage(app, "meru-app:");

      // oxlint-disable-next-line no-await-in-loop -- one launch at a time
      await findPage(app, standIn.url);

      // oxlint-disable-next-line no-await-in-loop -- one launch at a time
      const overlay = await findOverlayDocument(app);

      // oxlint-disable-next-line no-await-in-loop -- one launch at a time
      await shell.mouse.move(700, 20);
      // oxlint-disable-next-line no-await-in-loop -- one launch at a time
      await toggle(app);
      // oxlint-disable-next-line no-await-in-loop -- one launch at a time
      await expect(card(overlay)).toBeVisible();

      for (const theme of THEMES) {
        // oxlint-disable-next-line no-await-in-loop -- one scheme at a time
        await emulateTheme(app, theme);
        // oxlint-disable-next-line no-await-in-loop -- one scheme at a time
        await shootWindow(app, shell, shotPath(surface, theme));
      }

      // oxlint-disable-next-line no-await-in-loop -- one launch at a time
      await app.close();
    }
  });
});
