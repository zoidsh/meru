import type { ElectronApplication, Page } from "@playwright/test";

import {
  clickMenuItem,
  expect,
  findPage,
  readState,
  test,
  writeState,
} from "./lib/app.ts";
import { openProfiles, openSettings, profileRow } from "./lib/settings.ts";
import { THEMES, emulateTheme, onlyWithShots, shotPath } from "./lib/shots.ts";
import type { StandIn } from "./lib/stand-in.ts";

/** One profile, Home, with Gmail open and these saved searches. */
const seed = (
  userDataDir: string,
  standIn: StandIn,
  savedSearches?: Record<string, string>[]
) =>
  writeState(userDataDir, {
    profiles: [
      {
        id: "home",
        name: "Home",
        tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "gmail",
        ...(savedSearches && { savedSearches }),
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
  page.getByRole("button", { name: "Manage saved searches" });

const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "Saved searches" });

/** Opens the Saved searches dialog from the card's Manage…. */
const openDialog = async (page: Page) => {
  await manage(page).click();
  await expect(dialog(page)).toBeVisible();

  return dialog(page);
};

/**
 * The card's line saying how many searches the profile has, which describes
 * Manage…; found even while the dialog hides the page from the
 * accessibility tree.
 */
const expectCount = (page: Page, line: string) =>
  expect(
    page.getByRole("button", {
      name: "Manage saved searches",
      includeHidden: true,
    })
  ).toHaveAccessibleDescription(line);

/** The labels of the Mail menu's items that run a saved search, in order. */
const menuSearches = (app: ElectronApplication) =>
  app.evaluate(({ Menu }) => {
    const labels: string[] = [];
    const walk = (menu: Electron.Menu | null | undefined) => {
      for (const item of menu?.items ?? []) {
        // An item made without an id has none.
        if ((item.id as string | undefined)?.startsWith("savedSearch.open.")) {
          labels.push(item.label);
        }

        walk(item.submenu);
      }
    };

    walk(Menu.getApplicationMenu());

    return labels;
  });

const readSaved = async (userDataDir: string) => {
  const { profiles } = await readState<{
    profiles: { savedSearches?: unknown }[];
  }>(userDataDir);

  return profiles[0]?.savedSearches;
};

/** A saved search's row, named by its name, else its query. */
const row = (page: Page, shown: string) =>
  page.getByRole("group", { name: shown, exact: true });

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

const handle = (page: Page, shown: string) => button(page, `Move ${shown}`);

const addForm = (page: Page) =>
  page.getByRole("group", { name: "Add saved search" });

const searchField = (page: Page) =>
  addForm(page).getByRole("textbox", { name: "Search" });

const nameOf = (page: Page, shown: string) =>
  page.getByRole("textbox", { name: `Name of ${shown}` });

const add = async (page: Page, query: string, name?: string) => {
  await button(page, "Add search").click();
  await expect(searchField(page)).toBeFocused();
  await searchField(page).fill(query);

  if (name !== undefined) {
    await addForm(page).getByRole("textbox", { name: "Name" }).fill(name);
  }

  await addForm(page).getByRole("button", { name: "Save" }).click();
};

/**
 * Which edges of the dialog's list fade, read from the depths shadcn's
 * `scroll-fade` gives its mask at the top and the bottom.
 */
const fades = (page: Page) =>
  dialog(page)
    .getByRole("button", { name: /^Move /u })
    .first()
    .evaluate((element) => {
      const viewport = element.closest("[data-slot=scroll-area-viewport]");
      const style = viewport ? getComputedStyle(viewport) : undefined;
      // The animated value reads as a calc() mixing a percentage of the
      // mask's height, so a probe as tall as the list resolves it.
      const fadesAt = (edge: string) => {
        const box = document.createElement("div");
        const probe = document.createElement("div");

        box.style.height = `${viewport?.clientHeight ?? 0}px`;
        probe.style.height =
          style?.getPropertyValue(`--scroll-fade-${edge}`) ?? "0px";
        box.append(probe);
        document.body.append(box);

        const depth = probe.getBoundingClientRect().height;

        box.remove();

        return depth > 0;
      };

      return {
        masked: style?.maskImage.includes("gradient") ?? false,
        top: fadesAt("t"),
        bottom: fadesAt("b"),
      };
    });

/** Scrolls the dialog's list to its start, its middle or its end. */
const scrollList = (page: Page, to: "start" | "middle" | "end") =>
  dialog(page)
    .getByRole("button", { name: /^Move /u })
    .first()
    .evaluate((element, where) => {
      const viewport = element.closest("[data-slot=scroll-area-viewport]");

      if (viewport) {
        const range = viewport.scrollHeight - viewport.clientHeight;

        viewport.scrollTop = { start: 0, middle: range / 2, end: range }[where];
      }
    }, to);

/** The rows' names, else queries, in the order the dialog lists them. */
const listed = (page: Page) =>
  dialog(page)
    .getByRole("button", { name: /^Rename /u })
    .evaluateAll((buttons) =>
      buttons.map((each) =>
        (each.getAttribute("aria-label") ?? "").replace(/^Rename /u, "")
      )
    );

test("adds a search with and without a name, which the card counts, the Mail menu lists and a restart keeps", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seed(userDataDir, standIn);

  const first = await launchApp();
  const page = await openHome(first);

  await expectCount(page, "You haven't saved any searches yet.");
  await openDialog(page);
  await expect(button(page, "Add search")).toBeFocused();
  await expect(
    dialog(page).getByText("You haven't saved any searches yet.")
  ).toBeVisible();

  await add(page, " is:unread ");
  await expect(button(page, "Add search")).toBeFocused();
  await expectCount(page, "1 saved search");
  await add(page, "has:attachment", " Files ");
  await expect(button(page, "Add search")).toBeFocused();
  await add(page, "in:sent");
  await expectCount(page, "3 saved searches");

  await expect(row(page, "is:unread")).toBeVisible();
  await expect(row(page, "Files")).toContainText("has:attachment");
  await expect(row(page, "is:unread")).not.toContainText("has:attachment");
  await expect
    .poll(() => menuSearches(first))
    .toStrictEqual(["is:unread", "Files", "in:sent"]);
  await expect
    .poll(() => readSaved(userDataDir))
    .toMatchObject([
      { query: "is:unread" },
      { query: "has:attachment", label: "Files" },
      { query: "in:sent" },
    ]);
  await first.close();

  const second = await launchApp();
  const again = await openHome(second);

  await expectCount(again, "3 saved searches");
  await openDialog(again);
  await expect(button(again, "Rename is:unread")).toBeVisible();
  await expect(row(again, "Files")).toContainText("has:attachment");
  await expect
    .poll(() => menuSearches(second))
    .toStrictEqual(["is:unread", "Files", "in:sent"]);
});

test("refuses an empty and a repeated search with the reason under Search, and Cancel adds nothing", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seed(userDataDir, standIn, [{ id: "a", query: "is:unread" }]);

  const app = await launchApp();
  const page = await openHome(app);

  await openDialog(page);
  await add(page, "   ");

  const reason = addForm(page).getByRole("alert");

  await expect(reason).toHaveText("Enter a search.");
  await expect(searchField(page)).toBeFocused();
  await expect(searchField(page)).toHaveAttribute("aria-invalid", "true");
  await expect(searchField(page)).toHaveAccessibleDescription(
    "Enter a search."
  );

  await searchField(page).fill(" is:unread");
  await expect(reason).toHaveCount(0);
  await expect(searchField(page)).not.toHaveAttribute("aria-invalid");
  await searchField(page).press("Enter");
  await expect(reason).toHaveText("You've already saved this search.");
  await expect(searchField(page)).toBeFocused();

  await addForm(page).getByRole("button", { name: "Cancel" }).click();
  await expect(addForm(page)).toHaveCount(0);
  await expect(button(page, "Add search")).toBeFocused();
  expect(await readSaved(userDataDir)).toStrictEqual([
    { id: "a", query: "is:unread" },
  ]);
});

test("renames by Enter and by leaving the field, keeps the name on Escape with the dialog open, clears it when empty, and Remove moves focus on", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seed(userDataDir, standIn, [
    { id: "a", query: "is:unread" },
    { id: "b", query: "has:attachment", label: "Files" },
    { id: "c", query: "in:sent" },
  ]);

  const app = await launchApp();
  const page = await openHome(app);

  await openDialog(page);
  await button(page, "Rename is:unread").click();
  await expect(nameOf(page, "is:unread")).toBeFocused();
  await expect(nameOf(page, "is:unread")).toHaveAttribute(
    "placeholder",
    "is:unread"
  );
  await nameOf(page, "is:unread").fill("Unread");
  await nameOf(page, "is:unread").press("Enter");
  await expect(button(page, "Rename Unread")).toBeFocused();
  await expect(row(page, "Unread")).toContainText("is:unread");

  // Escape in the field is the field's: the dialog stays, and a second
  // Escape, on Rename, closes it.
  await button(page, "Rename Files").click();
  await nameOf(page, "Files").fill("Attachments");
  await nameOf(page, "Files").press("Escape");
  await expect(button(page, "Rename Files")).toBeFocused();
  await expect(row(page, "Files")).toBeVisible();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(manage(page)).toBeFocused();
  await openDialog(page);

  await button(page, "Rename Files").click();
  await nameOf(page, "Files").fill("Documents");
  await nameOf(page, "Files").press("Tab");
  await expect(row(page, "Documents")).toBeVisible();

  // Sent before the rename below, so its menu shows whether it removed one.
  await button(page, "Remove Unread").dispatchEvent("click", { detail: 2 });
  await button(page, "Rename Documents").click();
  await nameOf(page, "Documents").fill("");
  await nameOf(page, "Documents").press("Enter");
  await expect(row(page, "has:attachment")).toBeVisible();
  await expect
    .poll(() => menuSearches(app))
    .toStrictEqual(["Unread", "has:attachment", "in:sent"]);

  // Focus is checked once the row has gone, which redraws the rows after it.
  await button(page, "Remove Unread").click();
  await expect(row(page, "Unread")).toHaveCount(0);
  await expect(button(page, "Remove has:attachment")).toBeFocused();
  await button(page, "Remove in:sent").click();
  await expect(row(page, "in:sent")).toHaveCount(0);
  await expect(button(page, "Add search")).toBeFocused();
  await expect
    .poll(() => readSaved(userDataDir))
    .toStrictEqual([{ id: "b", query: "has:attachment" }]);
  await expect.poll(() => menuSearches(app)).toStrictEqual(["has:attachment"]);
  // One search has no handle and no line about dragging.
  await expect(
    dialog(page).getByRole("button", { name: /^Move /u })
  ).toHaveCount(0);
  await expect(dialog(page).getByText("Drag to reorder.")).toHaveCount(0);
});

test("removing the last row with the add form open focuses Search, Save or Cancel then focuses Add search, and Escape in the fields keeps the dialog", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seed(userDataDir, standIn, [
    { id: "a", query: "is:unread" },
    { id: "b", query: "in:sent" },
  ]);

  const app = await launchApp();
  const page = await openHome(app);

  await openDialog(page);
  await button(page, "Add search").click();
  await button(page, "Remove in:sent").click();
  await expect(row(page, "in:sent")).toHaveCount(0);
  await expect(searchField(page)).toBeFocused();
  await searchField(page).fill("is:starred");
  await addForm(page).getByRole("button", { name: "Save" }).click();
  await expect(button(page, "Add search")).toBeFocused();

  await button(page, "Add search").click();
  await button(page, "Remove is:starred").click();
  await expect(row(page, "is:starred")).toHaveCount(0);
  await expect(searchField(page)).toBeFocused();
  await addForm(page).getByRole("button", { name: "Cancel" }).click();
  await expect(button(page, "Add search")).toBeFocused();

  await button(page, "Add search").click();
  await button(page, "Remove is:unread").click();
  await expect(row(page, "is:unread")).toHaveCount(0);
  await expect(searchField(page)).toBeFocused();
  await searchField(page).press("Escape");
  await expect(button(page, "Add search")).toBeFocused();
  await expect(dialog(page)).toBeVisible();
});

test("a long query shows two lines, the whole of it in its title", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const query = Array.from({ length: 40 }, (_, at) => `label:l${at}`).join(" ");

  await seed(userDataDir, standIn, [
    { id: "a", query },
    { id: "b", query, label: "Long" },
  ]);

  const app = await launchApp();
  const page = await openHome(app);
  const lines = (shown: string) =>
    row(page, shown)
      .getByTitle(query, { exact: true })
      .evaluate(
        (element) =>
          element.getBoundingClientRect().height /
          Number(getComputedStyle(element).lineHeight.replace("px", ""))
      );

  await openDialog(page);

  expect([
    Math.round(await lines(query)),
    Math.round(await lines("Long")),
  ]).toStrictEqual([2, 2]);
});

test("a search saved from Gmail's menu shows in the open dialog and the card's count", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seed(userDataDir, standIn);

  const app = await launchApp();
  const view = await findPage(app, standIn.url);
  const page = await openHome(app);

  await openDialog(page);
  await view.evaluate(() => {
    location.hash = "#search/is%3Astarred";
  });
  await expect
    .poll(() =>
      app.evaluate(
        ({ Menu }) =>
          Menu.getApplicationMenu()?.getMenuItemById("savedSearch.save")
            ?.enabled
      )
    )
    .toBe(true);
  await clickMenuItem(app, "savedSearch.save");

  await expect(row(page, "is:starred")).toBeVisible();
  await expectCount(page, "1 saved search");
});

test("Manage… opens the dialog on its first handle; Escape, Done and a press outside close it back onto Manage…, and Done keeps a name being typed", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seed(userDataDir, standIn, [
    { id: "a", query: "is:unread" },
    { id: "b", query: "in:sent" },
  ]);

  const app = await launchApp();
  const page = await openHome(app);

  await openDialog(page);
  await expect(dialog(page)).toHaveAccessibleDescription(
    "Open these from the title bar or from Saved Searches in the Mail menu."
  );
  await expect(handle(page, "is:unread")).toBeFocused();
  // Two rows clip nothing, so neither edge fades.
  expect(await fades(page)).toStrictEqual({
    masked: true,
    top: false,
    bottom: false,
  });
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(manage(page)).toBeFocused();

  await openDialog(page);
  await button(page, "Done").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(manage(page)).toBeFocused();

  await openDialog(page);
  await page.mouse.click(4, 4);
  await expect(dialog(page)).toHaveCount(0);
  await expect(manage(page)).toBeFocused();

  await openDialog(page);
  await button(page, "Rename in:sent").click();
  await nameOf(page, "in:sent").fill("Sent");
  await button(page, "Done").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect
    .poll(() => readSaved(userDataDir))
    .toStrictEqual([
      { id: "a", query: "is:unread" },
      { id: "b", query: "in:sent", label: "Sent" },
    ]);
});

test("a handle moves its search with the arrow keys, keeping focus, saying so, saving a name being typed and leaving the add fields below; the Mail menu follows", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seed(userDataDir, standIn, [
    { id: "a", query: "is:unread" },
    { id: "b", query: "has:attachment", label: "Files" },
    { id: "c", query: "in:sent" },
  ]);

  const app = await launchApp();
  const page = await openHome(app);

  await openDialog(page);
  await expect(handle(page, "is:unread")).toHaveAccessibleDescription(
    "Drag to reorder."
  );
  // A press on the handle that never drags leaves its row as it was.
  await handle(page, "is:unread").click();
  expect(
    await handle(page, "is:unread").evaluate(
      (element) => element.parentElement?.draggable
    )
  ).toBeFalsy();
  await handle(page, "is:unread").press("ArrowDown");
  await expect
    .poll(() => listed(page))
    .toStrictEqual(["Files", "is:unread", "in:sent"]);
  await expect(handle(page, "is:unread")).toBeFocused();
  await expect(dialog(page).getByRole("status")).toHaveText(
    "is:unread is now 2 of 3 in your saved searches."
  );
  await expect
    .poll(() => menuSearches(app))
    .toStrictEqual(["Files", "is:unread", "in:sent"]);
  await handle(page, "is:unread").press("ArrowDown");
  await handle(page, "is:unread").press("ArrowDown");
  await expect
    .poll(() => listed(page))
    .toStrictEqual(["Files", "in:sent", "is:unread"]);

  // A name being typed is saved as its handle takes focus, then it moves.
  await button(page, "Rename in:sent").click();
  await nameOf(page, "in:sent").fill("Sent");
  await handle(page, "in:sent").focus();
  await page.keyboard.press("ArrowUp");
  await expect
    .poll(() => listed(page))
    .toStrictEqual(["Sent", "Files", "is:unread"]);
  await expect(handle(page, "Sent")).toBeFocused();

  // The add fields stay open, under the list.
  await button(page, "Add search").click();
  await searchField(page).fill("is:starred");
  await handle(page, "Files").focus();
  await page.keyboard.press("ArrowUp");
  await expect
    .poll(() => listed(page))
    .toStrictEqual(["Files", "Sent", "is:unread"]);
  await expect(searchField(page)).toHaveValue("is:starred");

  const under = await Promise.all([
    row(page, "is:unread").boundingBox(),
    addForm(page).boundingBox(),
  ]);

  expect((under[1]?.y ?? 0) > (under[0]?.y ?? 0)).toBeTruthy();
  await expect
    .poll(() => readSaved(userDataDir))
    .toStrictEqual([
      { id: "b", query: "has:attachment", label: "Files" },
      { id: "c", query: "in:sent", label: "Sent" },
      { id: "a", query: "is:unread" },
    ]);
});

const twelve = Array.from({ length: 12 }, (_, at) => ({
  id: `s${at}`,
  query: `label:list-${at + 1}`,
}));

test("twelve searches scroll inside the dialog under its title, over Add search, fading at the bottom at the top and at the top at the end, and a row moved past the bottom stays in view", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seed(userDataDir, standIn, twelve);

  const app = await launchApp();
  const page = await openHome(app);

  await openDialog(page);
  await expect(handle(page, "label:list-1")).toBeFocused();

  /** Whether the focused handle sits wholly inside the list's scrolling box. */
  const focusedInView = () =>
    page.evaluate(() => {
      const focused = document.activeElement;
      const box = focused
        ?.closest("[data-slot=scroll-area-viewport]")
        ?.getBoundingClientRect();
      const own = focused?.getBoundingClientRect();

      return (
        box !== undefined &&
        own !== undefined &&
        own.top >= box.top &&
        own.bottom <= box.bottom
      );
    });

  expect(
    await handle(page, "label:list-1").evaluate((element) => {
      const viewport = element.closest("[data-slot=scroll-area-viewport]");

      return viewport !== null && viewport.scrollHeight > viewport.clientHeight;
    })
  ).toBeTruthy();
  await expect(
    dialog(page).getByRole("heading", { name: "Saved searches" })
  ).toBeInViewport();
  await expect(button(page, "Add search")).toBeInViewport();
  await expect(button(page, "Done")).toBeInViewport();

  await expect
    .poll(() => fades(page))
    .toStrictEqual({ masked: true, top: false, bottom: true });
  await scrollList(page, "end");
  await expect
    .poll(() => fades(page))
    .toStrictEqual({ masked: true, top: true, bottom: false });
  await scrollList(page, "start");

  // The last handle wholly in view, moved down a place past the bottom.
  const last = await handle(page, "label:list-1").evaluate((element) => {
    const viewport = element.closest("[data-slot=scroll-area-viewport]");
    const bottom = viewport?.getBoundingClientRect().bottom ?? 0;

    return [
      ...(viewport?.querySelectorAll("button[aria-label^='Move ']") ?? []),
    ]
      .findLast((each) => each.getBoundingClientRect().bottom <= bottom)
      ?.getAttribute("aria-label")
      ?.replace(/^Move /u, "");
  });

  await handle(page, last ?? "").focus();
  await page.keyboard.press("ArrowDown");
  await expect(handle(page, last ?? "")).toBeFocused();
  await expect.poll(focusedInView).toBeTruthy();
});

test("at the smallest Settings window, twelve searches with Add search refusing a repeat keep the whole dialog inside the window, the list scrolling", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seed(userDataDir, standIn, twelve);

  const app = await launchApp();
  const page = await openHome(app);
  const url = page.url();

  await app.evaluate(({ BrowserWindow }, settings) => {
    const window = BrowserWindow.getAllWindows().find(
      (each) => each.webContents.getURL() === settings
    );
    const [width = 0, height = 0] = window?.getMinimumSize() ?? [];

    window?.setContentSize(width, height);
  }, url);
  await openDialog(page);
  await add(page, "label:list-1");
  await expect(addForm(page).getByRole("alert")).toHaveText(
    "You've already saved this search."
  );

  const fits = () =>
    dialog(page).evaluate((element) => {
      const box = element.getBoundingClientRect();

      return (
        box.top >= 0 &&
        box.left >= 0 &&
        box.bottom <= window.innerHeight &&
        box.right <= window.innerWidth
      );
    });

  await expect.poll(fits).toBeTruthy();
  await expect(
    dialog(page).getByRole("heading", { name: "Saved searches" })
  ).toBeInViewport({ ratio: 1 });
  await expect(searchField(page)).toBeInViewport({ ratio: 1 });
  await expect(addForm(page).getByRole("alert")).toBeInViewport({ ratio: 1 });
  await expect(button(page, "Done")).toBeInViewport({ ratio: 1 });
  // The list scrolls within its own box, which ends above the line under it.
  expect(
    await handle(page, "label:list-1").evaluate((element) => {
      const viewport = element.closest("[data-slot=scroll-area-viewport]");
      const list = viewport?.parentElement;
      const next = list?.nextElementSibling?.getBoundingClientRect();
      const own = viewport?.getBoundingClientRect();
      const box = list?.getBoundingClientRect();

      return {
        scrolls:
          viewport !== null &&
          viewport !== undefined &&
          viewport.scrollHeight > viewport.clientHeight,
        inside:
          own !== undefined &&
          box !== undefined &&
          own.bottom <= box.bottom + 0.5,
        above:
          box !== undefined && next !== undefined && box.bottom <= next.top,
      };
    })
  ).toStrictEqual({ scrolls: true, inside: true, above: true });
});

test.describe("shots", () => {
  test.beforeEach(onlyWithShots);

  test("the card empty and with three, the dialog with named and unnamed searches and handles, with a long list, and with the add form refusing a repeat, light and dark", async ({
    launchApp,
    standIn,
    userDataDir,
  }) => {
    await seed(userDataDir, standIn);

    const app = await launchApp();
    const page = await openHome(app);
    const card = page.getByRole("group", {
      name: "Saved searches",
      exact: true,
    });
    const shoot = async (surface: string) => {
      for (const theme of THEMES) {
        // oxlint-disable-next-line no-await-in-loop -- one theme at a time
        await emulateTheme(app, theme);
        // oxlint-disable-next-line no-await-in-loop -- one after another
        await page.screenshot({ path: shotPath(surface, theme) });
      }
    };

    await card.scrollIntoViewIfNeeded();
    await shoot("settings-saved-searches-card-empty");

    await openDialog(page);
    await add(page, "is:unread");
    await add(page, "has:attachment larger:10M", "Big attachments");
    await add(page, 'from:billing@example.com subject:"invoice"', "Invoices");
    await expect(row(page, "Invoices")).toBeVisible();
    await shoot("settings-saved-searches-dialog");

    await add(page, "is:unread");
    await expect(addForm(page).getByRole("alert")).toHaveText(
      "You've already saved this search."
    );
    await shoot("settings-saved-searches-dialog-add-refused");

    await button(page, "Done").click();
    await expect(dialog(page)).toHaveCount(0);
    await card.scrollIntoViewIfNeeded();
    await shoot("settings-saved-searches-card");

    await openDialog(page);

    for (const search of twelve) {
      // oxlint-disable-next-line no-await-in-loop -- one add after another
      await add(page, search.query);
    }

    await expectCount(page, "15 saved searches");
    await handle(page, "is:unread").focus();
    await shoot("settings-saved-searches-dialog-long");

    await scrollList(page, "middle");
    await expect
      .poll(() => fades(page))
      .toStrictEqual({ masked: true, top: true, bottom: true });
    await shoot("settings-saved-searches-dialog-long-middle");
    await scrollList(page, "start");

    await add(page, "is:unread");
    await expect(addForm(page).getByRole("alert")).toBeVisible();
    await shoot("settings-saved-searches-dialog-long-add-refused");
  });
});
