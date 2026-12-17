import type { ElectronApplication, Locator, Page } from "@playwright/test";
import { delay } from "es-toolkit";

import {
  clickMenuItem,
  expect,
  findOverlayDocument,
  findPage,
  readMenuItem,
  readState,
  readViews,
  test,
  writeState,
} from "./lib/app.ts";
import {
  ANY_SESSION,
  CALENDAR_EVENT_PATH,
  CALENDAR_TITLE,
  GRABBY_PATH,
  MY_ACCOUNT_TITLE,
  NEXT_WEEK_PATH,
  STAND_IN_TITLE,
} from "./lib/stand-in.ts";

const isMacOS = process.platform === "darwin";

/** As `overlay.e2e.ts`: whether the page holds Chromium's keyboard focus. */
const followRealFocus = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page);

  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });

  return () => page.evaluate(() => document.hasFocus());
};

/** Cmd+T or Ctrl+T in the page at `url`, as the system hands keys to it. */
const pressOpenApp = (app: ElectronApplication, url: string) =>
  app.evaluate(
    ({ webContents }, request) => {
      const page = webContents
        .getAllWebContents()
        .find((candidate) => candidate.getURL().startsWith(request.url));

      for (const type of ["keyDown", "keyUp"] as const) {
        page?.sendInputEvent({
          type,
          keyCode: "T",
          modifiers: [request.modifier],
        });
      }
    },
    { url, modifier: isMacOS ? ("meta" as const) : ("control" as const) }
  );

const nothingOpen = (shell: Page) =>
  shell.getByRole("region", { name: "No Google apps open" });

const options = (overlay: Page) => overlay.getByRole("option");

const readTabs = async (userDataDir: string) => {
  const { profiles } = await readState<{
    profiles: { tabs: { app: string }[]; selectedTabId: string }[];
  }>(userDataDir);

  return profiles[0]?.tabs.map((tab) => tab.app);
};

test("a link from Gmail to My Account opens it as a tab in the profile's own session, though New tab never lists it", async ({
  app,
  shell,
  standIn,
  userDataDir,
}) => {
  const gmail = await findPage(app, standIn.url);

  await gmail.getByRole("link", { name: "Open My Account" }).click();

  await expect(
    shell.getByRole("tablist", { name: "Tabs" }).getByRole("tab")
  ).toHaveText([STAND_IN_TITLE, MY_ACCOUNT_TITLE]);
  await expect
    .poll(() => readTabs(userDataDir))
    .toStrictEqual(["gmail", "myaccount"]);

  const partitions = await readViews(app).then(({ views }) =>
    views.map(({ url, partition }) => ({ url, partition }))
  );
  const [gmailView] = partitions;

  expect(partitions).toStrictEqual([
    { url: standIn.url, partition: gmailView?.partition },
    { url: standIn.myAccountUrl, partition: gmailView?.partition },
  ]);

  const overlay = await findOverlayDocument(app);

  await pressOpenApp(app, standIn.myAccountUrl);
  await expect(overlay.getByRole("dialog", { name: "New tab" })).toBeVisible();
  await expect(options(overlay)).toHaveCount(24);
  await expect(overlay.getByRole("option", { name: "My Account" })).toHaveCount(
    0
  );
});

test("Cmd or Ctrl+T opens New tab over the page, listing every app but the profile's Gmail; typing filters, the arrows and Enter open one as a tab with its page focused, and a second press closes it", async ({
  app,
  shell,
  standIn,
  userDataDir,
}) => {
  await findPage(app, standIn.url);
  const overlay = await findOverlayDocument(app);
  const overlayHasFocus = await followRealFocus(overlay);
  const field = overlay.getByRole("combobox", { name: "New tab" });

  await pressOpenApp(app, standIn.url);
  await expect(overlay.getByRole("dialog", { name: "New tab" })).toBeVisible();
  await expect(field).toBeFocused();
  await expect.poll(overlayHasFocus).toBeTruthy();
  await expect(
    overlay.getByRole("listbox", { name: "Google apps and bookmarks" })
  ).toBeVisible();
  // Every app but Gmail, which is open already, A to Z by name.
  await expect(options(overlay)).toHaveText([
    "Admin",
    "Ads",
    "Analytics",
    "Apps Script",
    "Calendar",
    "Chat",
    "Classroom",
    "Contacts",
    "Docs",
    "Drive",
    "Forms",
    "Gemini",
    "Gemini Notebook",
    "Groups",
    "Keep",
    "Meet",
    "Photos",
    "Search Console",
    "Sheets",
    "Sites",
    "Slides",
    "Tasks",
    "Vids",
    "Voice",
  ]);

  await field.fill("zz");
  await expect(overlay.getByText("No results.")).toBeVisible();
  await expect(options(overlay)).toHaveCount(0);

  await field.fill("S");
  await expect(options(overlay)).toHaveText([
    "Ads",
    "Analytics",
    "Apps Script",
    "Classroom",
    "Contacts",
    "Docs",
    "Forms",
    "Groups",
    "Photos",
    "Search Console",
    "Sheets",
    "Sites",
    "Slides",
    "Tasks",
    "Vids",
  ]);

  await field.fill("cal");
  await expect(options(overlay)).toHaveText(["Calendar"]);
  await field.press("Enter");

  const calendar = await findPage(app, standIn.calendarUrl);
  const calendarHasFocus = await followRealFocus(calendar);

  await expect(overlay.getByRole("dialog")).toHaveCount(0);
  await expect.poll(calendarHasFocus).toBeTruthy();
  await expect
    .poll(() => readTabs(userDataDir))
    .toStrictEqual(["gmail", "calendar"]);
  await expect(
    shell
      .getByRole("tablist", { name: "Tabs" })
      .getByRole("tab", { selected: true })
  ).toHaveAccessibleName(CALENDAR_TITLE);

  // Calendar may have more than one tab, so it is still listed.
  await pressOpenApp(app, standIn.calendarUrl);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("");
  // Every app but Gmail, which is open already, A to Z by name.
  await expect(options(overlay)).toHaveText([
    "Admin",
    "Ads",
    "Analytics",
    "Apps Script",
    "Calendar",
    "Chat",
    "Classroom",
    "Contacts",
    "Docs",
    "Drive",
    "Forms",
    "Gemini",
    "Gemini Notebook",
    "Groups",
    "Keep",
    "Meet",
    "Photos",
    "Search Console",
    "Sheets",
    "Sites",
    "Slides",
    "Tasks",
    "Vids",
    "Voice",
  ]);
  // A person's second press lands in the overlay's document, which only the
  // menu's accelerator hears.
  await clickMenuItem(app, "app.open");
  await expect(overlay.getByRole("dialog")).toHaveCount(0);

  await pressOpenApp(app, standIn.calendarUrl);
  // Home first, since the pointer resting over the card may have
  // highlighted a row, as on Windows and Linux.
  await field.press("Home");
  await expect(
    overlay.getByRole("option", { name: "Admin", selected: true })
  ).toBeVisible();
  // Down to Forms, the app after Drive, and back up.
  for (let step = 0; step < 10; step += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one key at a time
    await field.press("ArrowDown");
  }
  await field.press("ArrowUp");
  await expect(
    overlay.getByRole("option", { name: "Drive", selected: true })
  ).toBeVisible();
  await field.press("Enter");

  const drive = await findPage(app, standIn.driveUrl);

  await expect.poll(await followRealFocus(drive)).toBeTruthy();
  await expect
    .poll(() => readTabs(userDataDir))
    .toStrictEqual(["gmail", "calendar", "drive"]);
});

test("New tab is spaced as shadcn's Command: field and rows 8px in from the card, 4px between a group's last row and the line under it", async ({
  app,
  standIn,
}) => {
  await findPage(app, standIn.url);

  const overlay = await findOverlayDocument(app);

  await pressOpenApp(app, standIn.url);
  await expect(overlay.getByRole("dialog", { name: "New tab" })).toBeVisible();

  const spacing = await overlay.evaluate(() => {
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, which sees nothing outside
    const rect = (selector: string) => {
      const found = document.querySelector(selector);

      if (!found) {
        throw new Error(`Nothing is ${selector}`);
      }

      return found.getBoundingClientRect();
    };
    const card = rect("[data-overlay-card]");
    const field = rect(
      "[data-slot=command-input-wrapper] [data-slot=input-group]"
    );
    const items = [...document.querySelectorAll("[data-slot=command-item]")];
    const lastApp = items.at(-1)?.getBoundingClientRect();
    const line = rect("[data-slot=command-separator]");
    const heading = [...document.querySelectorAll("[cmdk-group-heading]")]
      .at(-1)
      ?.getBoundingClientRect();

    return {
      fieldLeft: field.left - card.left,
      fieldTop: field.top - card.top,
      rowLeft: (lastApp?.left ?? 0) - card.left,
      rowRight: card.right - (lastApp?.right ?? 0),
      aboveLine: line.top - (lastApp?.bottom ?? 0),
      belowLine: (heading?.top ?? 0) - line.bottom,
    };
  });

  expect(spacing).toStrictEqual({
    fieldLeft: 8,
    fieldTop: 8,
    rowLeft: 8,
    rowRight: 8,
    aboveLine: 4,
    belowLine: 4,
  });
});

test("New tab is first in the titlebar's right-hand group while the sidebar is hidden and below the last tab while it shows, pressed while open; a second click closes it, and Escape gives focus back to the page", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeState(userDataDir, {
    profiles: [
      { id: "a", name: "Default" },
      { id: "b", name: "Work" },
    ],
    selectedProfileId: "a",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const gmail = await findPage(app, standIn.url);
  const gmailHasFocus = await followRealFocus(gmail);
  const overlay = await findOverlayDocument(app);
  const header = shell.getByRole("banner", { name: "Title bar" });
  const titlebarButton = header.getByRole("button", { name: "New tab" });
  const sidebar = shell.getByRole("tablist", { name: "Tabs" });
  const dialog = overlay.getByRole("dialog", { name: "New tab" });

  await expect(titlebarButton).toHaveAttribute("title", /^New tab \(.+T\)$/u);

  const [open, inbox] = await Promise.all(
    [titlebarButton, header.getByRole("button", { name: "Unified inbox" })].map(
      (button) => button.boundingBox()
    )
  );

  // Right before Unified inbox, 4px apart.
  expect(
    Math.round((inbox?.x ?? 0) - (open?.x ?? 0) - (open?.width ?? 0))
  ).toBe(4);

  await titlebarButton.click();
  await expect(dialog).toBeVisible();
  await overlay.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect.poll(gmailHasFocus).toBeTruthy();

  await titlebarButton.click();
  await expect(dialog).toBeVisible();
  await expect(titlebarButton).toHaveAttribute("aria-pressed", "true");
  await titlebarButton.click();
  await expect(dialog).toHaveCount(0);
  await expect(titlebarButton).toHaveAttribute("aria-pressed", "false");

  await header.getByRole("button", { name: "Sidebar", exact: true }).click();
  await expect(sidebar).toBeVisible();
  await expect(titlebarButton).toHaveCount(0);

  const sidebarButton = shell.getByRole("button", { name: "New tab" });

  await expect(sidebarButton).toHaveCount(1);
  await sidebarButton.click();
  await expect(dialog).toBeVisible();
  await expect(sidebarButton).toHaveAttribute("aria-pressed", "true");
  await sidebarButton.click();
  await expect(dialog).toHaveCount(0);

  await shell.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(sidebarButton).toHaveText("New tab");

  await header.getByRole("button", { name: "Sidebar", exact: true }).click();
  await expect(sidebar).toHaveCount(0);
  await expect(titlebarButton).toBeVisible();
});

test("Gmail, unpinned, closes like any tab, leaving No Google apps open, focus in the shell and Close Tab off, and New tab there lists it to open again; a relaunch keeps it all", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  standIn.setFeed(ANY_SESSION, { unreadCount: 0 });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");

  await findPage(app, standIn.url);
  const shellHasFocus = await followRealFocus(shell);
  const menuItem = (id: string) =>
    readMenuItem(app, id).then(({ label, enabled }) => [label, enabled]);
  const stored = () =>
    readState<{
      profiles: { tabs: object[]; selectedTabId: string }[];
    }>(userDataDir).then(({ profiles: [profile] }) => [
      profile?.tabs,
      profile?.selectedTabId,
    ]);

  expect([
    await menuItem("tab.pin"),
    await menuItem("tab.close"),
  ]).toStrictEqual([
    ["Unpin Tab", true],
    ["Close Tab", false],
  ]);

  await clickMenuItem(app, "tab.pin");
  await expect
    .poll(() => menuItem("tab.close"))
    .toStrictEqual(["Close Tab", true]);
  await clickMenuItem(app, "tab.close", standIn.url);

  await expect
    .poll(() => readViews(app).then(({ views }) => views))
    .toStrictEqual([]);
  // The suite's app is never active on macOS, where the window's own page then takes no focus.
  if (!isMacOS) {
    await expect.poll(shellHasFocus).toBeTruthy();
  }
  await expect.poll(stored).toStrictEqual([[], ""]);
  await expect(nothingOpen(shell)).toBeVisible();
  await expect(
    nothingOpen(shell).getByText(
      "Open Gmail, Calendar or another Google app in this profile."
    )
  ).toBeVisible();
  expect([
    await menuItem("tab.pin"),
    await menuItem("tab.close"),
  ]).toStrictEqual([
    ["Pin Tab", false],
    ["Close Tab", false],
  ]);
  await app.close();

  const second = await launchApp();
  const secondShell = await findPage(second, "meru-app:");
  const secondOverlay = await findOverlayDocument(second);

  await expect
    .poll(() => readViews(second).then(({ views }) => views))
    .toStrictEqual([]);
  await expect(
    secondShell
      .getByRole("banner", { name: "Title bar" })
      .getByRole("button", { name: "New tab" })
  ).toBeVisible();
  await nothingOpen(secondShell)
    .getByRole("button", { name: "New tab" })
    .click();
  // All twenty-three listed, Gmail first, then the rest A to Z by name: not
  // My Account, which only a link opens.
  await expect(options(secondOverlay)).toHaveText([
    "Gmail",
    "Admin",
    "Ads",
    "Analytics",
    "Apps Script",
    "Calendar",
    "Chat",
    "Classroom",
    "Contacts",
    "Docs",
    "Drive",
    "Forms",
    "Gemini",
    "Gemini Notebook",
    "Groups",
    "Keep",
    "Meet",
    "Photos",
    "Search Console",
    "Sheets",
    "Sites",
    "Slides",
    "Tasks",
    "Vids",
    "Voice",
  ]);
  await secondOverlay.getByRole("option", { name: "Gmail" }).click();

  await findPage(second, standIn.url);
  await expect(nothingOpen(secondShell)).toHaveCount(0);
  await expect.poll(stored).toStrictEqual([
    [
      {
        id: "gmail",
        app: "gmail",
        url: standIn.url,
        title: expect.any(String),
        pinned: false,
      },
    ],
    "gmail",
  ]);
});

/**
 * Which of the named pages holds Chromium's keyboard focus, each followed
 * for real; main's `isFocused` is false for all under the test flag, whose
 * app is never active.
 */
const focusHolders = async (pages: Record<string, Page>) => {
  const holding = await Promise.all(
    Object.entries(pages).map(async ([name, page]) =>
      (await page.evaluate(() => document.hasFocus())) ? [name] : []
    )
  );

  return holding.flat();
};

test("New tab's field has focus over a split whose other page takes focus as it loads and whenever it loses it, and keeps it once the pages settle", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const grabbyUrl = `${standIn.driveUrl}${GRABBY_PATH.slice(1)}`;

  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          { id: "c", app: "calendar", url: standIn.calendarUrl, title: "" },
          { id: "d", app: "drive", url: grabbyUrl, title: "" },
        ],
        selectedTabId: "d",
        splits: [
          {
            root: {
              direction: "row",
              children: [
                { size: 0.5, pane: "c" },
                { size: 0.5, pane: "d" },
              ],
            },
          },
        ],
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const calendar = await findPage(app, standIn.calendarUrl);
  const grabby = await findPage(app, grabbyUrl);
  const overlay = await findOverlayDocument(app);

  // Every page as Chromium has it, so the stand-in's grab is real.
  await followRealFocus(calendar);
  await followRealFocus(grabby);
  await followRealFocus(overlay);

  /**
   * Each page taking focus after a card took it, as a page's own grab does
   * where the app is active, which the suite's never is; then the card's
   * field has it, checked again a while later, since such a grab comes late.
   */
  const keepsFocus = async (field: Locator) => {
    await expect(field).toBeFocused();

    for (const url of [grabbyUrl, standIn.calendarUrl]) {
      // oxlint-disable-next-line no-await-in-loop -- one page after the other
      await app.evaluate(({ webContents }, pageUrl) => {
        webContents
          .getAllWebContents()
          .find((contents) => contents.getURL().startsWith(pageUrl))
          ?.focus();
      }, url);
      // The card takes it back on the next turn, so a second grab before
      // then would land while the first is still being undone.
      // oxlint-disable-next-line no-await-in-loop -- one page after the other
      await expect
        .poll(() => focusHolders({ calendar, grabby, overlay }))
        .toStrictEqual(["overlay"]);
    }

    for (let check = 0; check < 5; check += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one check after another
      await expect(field).toBeFocused();
      // oxlint-disable-next-line no-await-in-loop -- one check after another
      await expect
        .poll(() => focusHolders({ calendar, grabby, overlay }))
        .toStrictEqual(["overlay"]);
      // oxlint-disable-next-line no-await-in-loop -- one check after another
      await delay(200);
    }
  };

  await expect
    .poll(() => grabby.evaluate(() => document.activeElement?.id))
    .toBe("grabby");
  await pressOpenApp(app, grabbyUrl);
  await expect(overlay.getByRole("dialog", { name: "New tab" })).toBeVisible();
  await keepsFocus(overlay.getByRole("combobox", { name: "New tab" }));
});

test("a bookmark no tab shows opens in its app's links tab, selected, rather than a new tab", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const week = `${standIn.calendarUrl}${NEXT_WEEK_PATH.slice(1)}`;
  const event = `${standIn.calendarUrl}${CALENDAR_EVENT_PATH.slice(1)}`;

  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          {
            id: "c",
            app: "calendar",
            url: week,
            title: CALENDAR_TITLE,
            opensLinks: true,
          },
        ],
        selectedTabId: "gmail",
        bookmarks: [
          { id: "b", url: event, title: "Planning", app: "calendar" },
        ],
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const overlay = await findOverlayDocument(app);

  await findPage(app, standIn.url);
  await clickMenuItem(app, "app.open");
  await options(overlay).filter({ hasText: "Planning" }).click();

  await expect
    .poll(async () => {
      const { views } = await readViews(app);

      return views.filter((view) => view.visible).map(({ url }) => url);
    })
    .toStrictEqual([event]);
  expect(await readTabs(userDataDir)).toStrictEqual(["gmail", "calendar"]);
});
