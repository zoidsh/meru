import type { ElectronApplication, Page } from "@playwright/test";

import { expect, findPage, readState, test, writeState } from "./lib/app.ts";
import { openProfiles, openSettings, profileRow } from "./lib/settings.ts";
import { THEMES, emulateTheme, onlyWithShots, shotPath } from "./lib/shots.ts";
import {
  LABEL_GREY,
  labelPaint,
  labelPart,
  showLabel,
} from "./lib/stand-in.ts";
import type { StandIn } from "./lib/stand-in.ts";

/** A nested label whose name holds a quote and a bracket, as a person may name one. */
const LABEL = 'Clients/Acme "A" [1]';

const RED = "rgb(217, 48, 37)";

const WHITE = "rgb(255, 255, 255)";

const BLACK = "rgb(0, 0, 0)";

/** One profile, Home, with Gmail open, and these label colors stored. */
const seed = (userDataDir: string, standIn: StandIn, labelColors?: unknown[]) =>
  writeState(userDataDir, {
    profiles: [
      {
        id: "home",
        name: "Home",
        tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "gmail",
        ...(labelColors && { labelColors }),
      },
    ],
    selectedProfileId: "home",
  });

const openHome = async (app: ElectronApplication) => {
  const page = await openSettings(app);

  await openProfiles(page);
  await profileRow(page, "Home").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Home");

  return page;
};

const card = (page: Page) =>
  page.getByRole("group", { name: "Label colors", exact: true });

const addButton = (page: Page) =>
  page.getByRole("button", { name: "Add label color", exact: true });

/** Marks the document, so a reload would be seen by the mark gone. */
const markDocument = (view: Page) =>
  view.evaluate(() => {
    Reflect.set(globalThis, "meruTestNotReloaded", true);
  });

const notReloaded = (view: Page) =>
  view.evaluate(() => Reflect.get(globalThis, "meruTestNotReloaded") === true);

const GREY = {
  listChip: LABEL_GREY,
  listText: "rgb(68, 71, 70)",
  threadChip: LABEL_GREY,
  threadText: BLACK,
  navIcon: LABEL_GREY,
};

test("a color added in Settings colors the label's chips and navigation icon at once, and removing it gives them back to Gmail", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn);

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);

  await showLabel(gmail, LABEL);
  await markDocument(gmail);
  await expect.poll(() => labelPaint(gmail, LABEL)).toStrictEqual(GREY);

  const page = await openHome(app);

  await expect(
    card(page).getByText("You haven't added any label colors yet.")
  ).toBeVisible();
  await addButton(page).click();

  const name = page.getByRole("textbox", { name: "Name of New label" });

  await expect(name).toBeFocused();
  await name.fill(`  ${LABEL} `);
  await name.press("Enter");

  const row = page.getByRole("group", { name: LABEL, exact: true });

  await expect(row).toBeVisible();
  // The name as stored, trimmed, while the field still has focus.
  await expect(
    row.getByRole("textbox", { name: `Name of ${LABEL}` })
  ).toHaveValue(LABEL);
  // An unchanged default, Gmail's blue, already colors it.
  await expect
    .poll(() => labelPart(gmail, LABEL, "listChip"))
    .toBe("rgb(26, 115, 232)");

  await row.getByLabel(`Color of ${LABEL}`, { exact: true }).fill("#d93025");
  await expect
    .poll(() => labelPaint(gmail, LABEL))
    .toStrictEqual({
      listChip: RED,
      listText: WHITE,
      threadChip: RED,
      threadText: WHITE,
      navIcon: RED,
    });

  await row.getByRole("combobox", { name: `Text color of ${LABEL}` }).click();
  await page.getByRole("option", { name: "Black" }).click();
  await expect.poll(() => labelPart(gmail, LABEL, "listText")).toBe(BLACK);

  await expect
    .poll(async () => {
      const { profiles } = await readState<{
        profiles: { labelColors?: unknown }[];
      }>(userDataDir);

      return profiles[0]?.labelColors;
    })
    .toStrictEqual([
      {
        id: expect.any(String),
        label: LABEL,
        color: "#d93025",
        textColor: "black",
      },
    ]);

  await row.getByRole("button", { name: `Remove ${LABEL}` }).click();
  await expect(addButton(page)).toBeFocused();
  await expect.poll(() => labelPaint(gmail, LABEL)).toStrictEqual(GREY);
  expect(await notReloaded(gmail)).toBe(true);
});

test("a stored color without a name lists as New label beside a named one, and a new document of the page gets the colors at its load", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn, [
    { id: "a", label: "", color: "#d93025", textColor: "auto" },
    { id: "b", label: LABEL, color: "#0b8043", textColor: "white" },
  ]);

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);

  await showLabel(gmail, LABEL);
  await expect
    .poll(() => labelPart(gmail, LABEL, "navIcon"))
    .toBe("rgb(11, 128, 67)");

  const page = await openHome(app);

  await expect(
    page.getByRole("textbox", { name: "Name of New label" })
  ).toHaveValue("");
  await expect(
    page.getByRole("textbox", { name: `Name of ${LABEL}` })
  ).toHaveValue(LABEL);

  await gmail.reload();
  await showLabel(gmail, LABEL);
  await expect
    .poll(() => labelPart(gmail, LABEL, "threadChip"))
    .toBe("rgb(11, 128, 67)");
});

test.describe("shots", () => {
  test.beforeEach(onlyWithShots);

  test("the card empty and with label colors, light and dark", async ({
    launchApp,
    standIn,
    userDataDir,
  }) => {
    await seed(userDataDir, standIn);

    const app = await launchApp();
    const page = await openHome(app);
    const shoot = async (surface: string) => {
      await card(page).scrollIntoViewIfNeeded();

      for (const theme of THEMES) {
        // oxlint-disable-next-line no-await-in-loop -- one theme at a time
        await emulateTheme(app, theme);
        // oxlint-disable-next-line no-await-in-loop -- one after another
        await page.screenshot({ path: shotPath(surface, theme) });
      }
    };

    await shoot("settings-label-colors-empty");

    for (const [label, color] of [
      ["Work", "#d93025"],
      ["Clients/Acme", "#0b8043"],
      ["Receipts", "#fbbc04"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one row after another
      await addButton(page).click();

      const name = page.getByRole("textbox", { name: "Name of New label" });

      // oxlint-disable-next-line no-await-in-loop -- one row after another
      await name.fill(label);
      // oxlint-disable-next-line no-await-in-loop -- one row after another
      await name.press("Enter");
      // oxlint-disable-next-line no-await-in-loop -- one row after another
      await expect(
        page.getByRole("group", { name: label, exact: true })
      ).toBeVisible();
      // oxlint-disable-next-line no-await-in-loop -- one row after another
      await page.getByLabel(`Color of ${label}`, { exact: true }).fill(color);
    }

    await page.getByLabel("Color of Receipts", { exact: true }).blur();
    await shoot("settings-label-colors");
  });
});
