import type { ElectronApplication, Page } from "@playwright/test";

import {
  clickMenuItem,
  expect,
  findPage,
  readMenuItem,
  readState,
  test,
  writeState,
} from "./lib/app.ts";
import {
  listFades,
  openProfiles,
  openSettings,
  profileRow,
  scrollList,
} from "./lib/settings.ts";
import { THEMES, emulateTheme, onlyWithShots, shotPath } from "./lib/shots.ts";
import type { StandIn } from "./lib/stand-in.ts";
import { CALENDAR_TITLE } from "./lib/stand-in.ts";

const LONG_TITLE =
  "Quarterly planning notes for the whole team, with every open question and the decisions taken so far";

const doc = (id: string, title: string, app = "docs") => ({
  id,
  url: `https://docs.google.com/document/d/${id}/edit`,
  title,
  app,
});

/** One profile, Home, with Gmail and Calendar open, Calendar selected. */
const seed = (userDataDir: string, standIn: StandIn, bookmarks: unknown[]) =>
  writeState(userDataDir, {
    profiles: [
      {
        id: "home",
        name: "Home",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          { id: "c", app: "calendar", url: standIn.calendarUrl, title: "" },
        ],
        selectedTabId: "c",
        bookmarks,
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

const manage = (page: Page) =>
  page.getByRole("button", { name: "Manage bookmarks" });

const dialog = (page: Page) => page.getByRole("dialog", { name: "Bookmarks" });

const openDialog = async (page: Page) => {
  await manage(page).click();
  await expect(dialog(page)).toBeVisible();
};

/**
 * The card's line, which describes Manage…; found even while the dialog
 * hides the page from the accessibility tree.
 */
const expectCount = (page: Page, line: string) =>
  expect(
    page.getByRole("button", { name: "Manage bookmarks", includeHidden: true })
  ).toHaveAccessibleDescription(line);

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

/** The bookmarks' titles in the order the dialog lists them. */
const listed = (page: Page) =>
  dialog(page)
    .getByRole("button", { name: /^Remove /u })
    .evaluateAll((buttons) =>
      buttons.map((each) =>
        (each.getAttribute("aria-label") ?? "").replace(/^Remove /u, "")
      )
    );

const storedIds = async (userDataDir: string) => {
  const { profiles } = await readState<{
    profiles: { bookmarks?: { id: string }[] }[];
  }>(userDataDir);

  return profiles[0]?.bookmarks?.map(({ id }) => id);
};

test("the Bookmarks card follows Saved searches with its count, and Manage… opens the list of icon, title and app, a long title whole on hover, with Remove and the handle alone", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seed(userDataDir, standIn, [
    doc("a", "Roadmap"),
    doc("b", LONG_TITLE),
    doc("c", "Budget", "sheets"),
  ]);

  const app = await launchApp();
  const page = await openHome(app);
  // The cards titled by their legends, top to bottom.
  const cards = await page
    .getByRole("group")
    .evaluateAll((groups) =>
      groups.flatMap(
        (group) => group.querySelector(":scope > legend")?.textContent ?? []
      )
    );

  expect(cards.indexOf("Bookmarks")).toBe(cards.indexOf("Saved searches") + 1);
  await expectCount(page, "3 bookmarks");
  await openDialog(page);
  await expect(dialog(page)).toHaveAccessibleDescription(
    "Open these from New tab."
  );
  await expect(button(page, "Move Roadmap")).toBeFocused();
  await expect(button(page, "Move Roadmap")).toHaveAccessibleDescription(
    "Drag to reorder."
  );
  // Three rows clip nothing, so neither edge fades.
  expect(await listFades(dialog(page))).toStrictEqual({
    masked: true,
    top: false,
    bottom: false,
  });
  await expect
    .poll(() => listed(page))
    .toStrictEqual(["Roadmap", LONG_TITLE, "Budget"]);

  const row = (title: string) =>
    button(page, `Remove ${title}`).evaluate((remove) => {
      const element = remove.parentElement;
      const parts = [...(element?.children ?? [])] as HTMLElement[];

      return {
        text: element?.textContent,
        icon: parts.some((part) => part.tagName.toLowerCase() === "svg"),
        titled: parts.find(
          (part) => part.title !== "" && part.textContent === part.title
        )?.title,
        cut: parts.some(
          (part) =>
            part.title !== "" &&
            part.scrollWidth > part.clientWidth &&
            getComputedStyle(part).textOverflow === "ellipsis"
        ),
      };
    });

  expect(await row("Budget")).toMatchObject({
    text: "BudgetSheets",
    icon: true,
    titled: "Budget",
  });
  expect(await row(LONG_TITLE)).toMatchObject({
    titled: LONG_TITLE,
    cut: true,
  });
  // Only the handle and Remove act on a row.
  expect(
    await dialog(page)
      .getByRole("button")
      .evaluateAll((buttons) =>
        buttons.map(
          (each) => each.getAttribute("aria-label") ?? each.textContent
        )
      )
  ).toStrictEqual([
    "Move Roadmap",
    "Remove Roadmap",
    `Move ${LONG_TITLE}`,
    `Remove ${LONG_TITLE}`,
    "Move Budget",
    "Remove Budget",
    "Done",
  ]);
  await expect(dialog(page).getByRole("link")).toHaveCount(0);
  await expect(dialog(page).getByRole("textbox")).toHaveCount(0);

  // A press on the handle that never drags leaves its row as it was.
  await button(page, "Move Budget").click();
  expect(
    await button(page, "Move Budget").evaluate(
      (element) => element.parentElement?.draggable
    )
  ).toBeFalsy();

  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(manage(page)).toBeFocused();
});

test("Remove takes a bookmark out at once, focus on the next Remove, else the one before, and the last leaves it on the empty line inside the dialog", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seed(userDataDir, standIn, [
    doc("a", "Roadmap"),
    doc("b", "Notes"),
    doc("c", "Budget", "sheets"),
  ]);

  const app = await launchApp();
  const page = await openHome(app);

  await openDialog(page);
  await button(page, "Remove Notes").click();
  await expect(button(page, "Remove Notes")).toHaveCount(0);
  await expect(button(page, "Remove Budget")).toBeFocused();
  await expectCount(page, "2 bookmarks");
  await button(page, "Remove Budget").click();
  await expect(button(page, "Remove Budget")).toHaveCount(0);
  await expect(button(page, "Remove Roadmap")).toBeFocused();
  // One bookmark has no handle and no line about dragging.
  await expect(
    dialog(page).getByRole("button", { name: /^Move /u })
  ).toHaveCount(0);
  await expect(dialog(page).getByText("Drag to reorder.")).toHaveCount(0);
  await button(page, "Remove Roadmap").click();

  const empty = dialog(page).getByText("You haven't bookmarked any pages yet.");

  await expect(empty).toBeFocused();
  await expectCount(page, "You haven't bookmarked any pages yet.");
  await expect.poll(() => storedIds(userDataDir)).toStrictEqual([]);
});

test("a page bookmarked with Bookmark Tab shows in the card's count and the open dialog; the arrows move a bookmark, which a restart keeps", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seed(userDataDir, standIn, [doc("a", "Roadmap"), doc("b", "Notes")]);

  const first = await launchApp();

  await findPage(first, standIn.calendarUrl);

  const page = await openHome(first);

  await openDialog(page);
  await expect
    .poll(() => readMenuItem(first, "tab.bookmark"))
    .toMatchObject({ label: "Bookmark Tab", enabled: true });
  await clickMenuItem(first, "tab.bookmark");
  await expect
    .poll(() => listed(page))
    .toStrictEqual(["Roadmap", "Notes", CALENDAR_TITLE]);
  await expectCount(page, "3 bookmarks");

  const handle = button(page, `Move ${CALENDAR_TITLE}`);

  await handle.focus();
  await handle.press("ArrowUp");
  await expect(dialog(page).getByRole("status")).toHaveText(
    `${CALENDAR_TITLE} is now 2 of 3 in your bookmarks.`
  );
  await expect(handle).toBeFocused();
  await handle.press("ArrowUp");
  await expect
    .poll(() => listed(page))
    .toStrictEqual([CALENDAR_TITLE, "Roadmap", "Notes"]);
  // At the top, up does nothing.
  await handle.press("ArrowUp");
  await expect(handle).toBeFocused();
  await first.close();

  const second = await launchApp();
  const again = await openHome(second);

  await openDialog(again);
  await expect
    .poll(() => listed(again))
    .toStrictEqual([CALENDAR_TITLE, "Roadmap", "Notes"]);
});

/** Four bookmarks across three apps, one with a long title. */
const SHORT = [
  doc("a", "Roadmap"),
  doc("b", LONG_TITLE),
  doc("c", "Budget", "sheets"),
  {
    id: "d",
    url: "https://calendar.google.com/calendar/u/0/r/week",
    title: "Week",
    app: "calendar",
  },
];

/** Those and twelve more, enough for the list to scroll. */
const LONG = [
  ...SHORT,
  ...Array.from({ length: 12 }, (_, at) =>
    doc(`n${at}`, `Meeting notes ${at + 1}`)
  ),
];

test("a long list fades at the bottom at the top, at the top at the end, and at both edges between", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seed(userDataDir, standIn, LONG);

  const app = await launchApp();
  const page = await openHome(app);

  await openDialog(page);
  await expect
    .poll(() => listFades(dialog(page)))
    .toStrictEqual({ masked: true, top: false, bottom: true });
  await scrollList(dialog(page), "middle");
  await expect
    .poll(() => listFades(dialog(page)))
    .toStrictEqual({ masked: true, top: true, bottom: true });
  await scrollList(dialog(page), "end");
  await expect
    .poll(() => listFades(dialog(page)))
    .toStrictEqual({ masked: true, top: true, bottom: false });
});

/** Pictures the Settings window in each theme. */
const shootEach = async (
  app: ElectronApplication,
  page: Page,
  surface: string
) => {
  for (const theme of THEMES) {
    // oxlint-disable-next-line no-await-in-loop -- one theme at a time
    await emulateTheme(app, theme);
    // oxlint-disable-next-line no-await-in-loop -- one after another
    await page.screenshot({ path: shotPath(surface, theme) });
  }
};

test.describe("shots", () => {
  test.beforeEach(onlyWithShots);

  test("the Bookmarks card, and its dialog with a short and a long list, light and dark", async ({
    launchApp,
    standIn,
    userDataDir,
  }) => {
    await seed(userDataDir, standIn, SHORT);

    const first = await launchApp();
    const page = await openHome(first);

    await manage(page).scrollIntoViewIfNeeded();
    await shootEach(first, page, "settings-bookmarks-card");
    await openDialog(page);
    await shootEach(first, page, "settings-bookmarks-dialog");
    await first.close();

    await seed(userDataDir, standIn, LONG);

    const second = await launchApp();
    const again = await openHome(second);

    await openDialog(again);
    await shootEach(second, again, "settings-bookmarks-dialog-long");

    // Halfway down, the list fading at both edges.
    await scrollList(dialog(again), "middle");
    await expect
      .poll(() => listFades(dialog(again)))
      .toStrictEqual({ masked: true, top: true, bottom: true });
    await shootEach(second, again, "settings-bookmarks-dialog-long-middle");
  });
});
