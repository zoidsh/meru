import type { ElectronApplication, Locator, Page } from "@playwright/test";
import { isEqual } from "es-toolkit";

import { contentViewBounds } from "#core/layout.ts";
import type { Platform } from "#core/platform.ts";
import { sidebarWidth } from "#core/sidebar.ts";
import type { SidebarState } from "#core/sidebar.ts";

import {
  chooseContextMenuItem,
  expect,
  findPage,
  openContextMenu,
  readViews,
  test,
  writeState,
} from "./lib/app.ts";
import { DRIVE_TITLE, STAND_IN_TITLE } from "./lib/stand-in.ts";

const platform = process.platform as Platform;

/** Where the shown view sits, beside what the window's content area is. */
const frontView = async (app: ElectronApplication) => {
  const { area, views } = await readViews(app);

  return {
    bounds: views.find((view) => view.visible)?.bounds,
    area,
  };
};

const expectSidebar = async (
  app: ElectronApplication,
  shell: Page,
  state: SidebarState,
  left: number
) => {
  await expect
    .poll(async () => {
      const { bounds, area } = await frontView(app);

      return [
        bounds?.x,
        isEqual(
          bounds,
          contentViewBounds(
            area,
            { sidebar: state, trialFooter: true },
            platform
          )
        ),
      ];
    })
    .toStrictEqual([left, true]);
  await expect(shell.getByRole("tablist", { name: "Tabs" })).toHaveCount(
    state === "hidden" ? 0 : 1
  );
  await expect(
    shell.getByRole("button", { name: "Sidebar", exact: true })
  ).toHaveAttribute("aria-pressed", String(state !== "hidden"));
};

test("the sidebar is hidden for one tab, narrow for two apps and wide for two tabs of one app, and the titlebar's toggle hides and shows it with the view following", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const gmail = { id: "gmail", app: "gmail", url: standIn.url, title: "" };
  const calendar = (id: string) => ({
    id,
    app: "calendar",
    url: standIn.calendarUrl,
    title: id,
  });

  await writeState(userDataDir, {
    profiles: [
      { id: "one", name: "One", tabs: [gmail] },
      { id: "two", name: "Two", tabs: [gmail, calendar("c1")] },
      {
        id: "three",
        name: "Three",
        tabs: [gmail, calendar("c1"), calendar("c2")],
      },
    ],
    selectedProfileId: "one",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const profile = (name: string) =>
    shell
      .getByRole("group", { name: "Profiles" })
      .getByRole("button", { name });

  await findPage(app, standIn.url);
  await expectSidebar(app, shell, "hidden", 8);

  await profile("Two").click();
  await expectSidebar(app, shell, "narrow", sidebarWidth("narrow", platform));

  const toggle = shell.getByRole("button", { name: "Sidebar", exact: true });
  const toggleBox = await toggle.boundingBox();
  const { bounds } = await frontView(app);

  // Elsewhere the toggle sits 8px from the window's edge, too near to line
  // the page up with, so the column keeps its own width.
  expect(bounds?.x).toBe(platform === "darwin" ? toggleBox?.x : 64);

  await profile("Three").click();
  await expectSidebar(app, shell, "wide", 224);

  await toggle.click();
  await expectSidebar(app, shell, "hidden", 8);

  await toggle.click();
  await expectSidebar(app, shell, "wide", 224);
});

test("a right click on the sidebar's empty space shows Reopen Closed Tab alone, which reopens; one on New tab shows no menu", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          { id: "c1", app: "calendar", url: standIn.calendarUrl, title: "c1" },
          { id: "c2", app: "calendar", url: standIn.calendarUrl, title: "c2" },
        ],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const tabs = shell.getByRole("tablist", { name: "Tabs" }).getByRole("tab");
  const newTab = shell.getByRole("button", { name: "New tab", exact: true });
  const accelerator =
    platform === "darwin" ? "Command+Shift+T" : "Control+Shift+T";

  await expect(tabs).toHaveCount(3);
  await newTab.click({ button: "right" });

  // Below New tab, read afresh since the sidebar narrows as a tab closes.
  const emptySpace = async () => {
    const below = await newTab.boundingBox();

    await shell.mouse.click(
      (below?.x ?? 0) + (below?.width ?? 0) / 2,
      (below?.y ?? 0) + (below?.height ?? 0) + 40,
      { button: "right" }
    );
  };
  const shown = await openContextMenu(app, emptySpace);

  expect(shown.items).toStrictEqual([`Reopen Closed Tab (off) ${accelerator}`]);
  // New tab's click came first, so a menu of its would be counted before.
  expect(
    await app.evaluate(
      () =>
        (Reflect.get(globalThis, "meruTestContextMenus") as unknown[]).length
    )
  ).toBe(1);

  await tabs.nth(2).press("Delete");
  await expect(tabs).toHaveCount(2);

  const enabled = await openContextMenu(app, emptySpace);

  expect(enabled.items).toStrictEqual([`Reopen Closed Tab ${accelerator}`]);
  await chooseContextMenuItem(app, "Reopen Closed Tab");
  await expect(tabs).toHaveCount(3);
});

/** Presses `keyCode` with `modifiers` in the page at `url`, as the system hands keys to it. */
const pressInPage = (
  app: ElectronApplication,
  url: string,
  keyCode: string,
  modifiers: ("meta" | "control" | "alt")[]
) =>
  app.evaluate(
    ({ webContents }, request) => {
      const page = webContents
        .getAllWebContents()
        .find((candidate) => candidate.getURL().startsWith(request.url));

      for (const type of ["keyDown", "keyUp"] as const) {
        page?.sendInputEvent({
          type,
          keyCode: request.keyCode,
          modifiers: request.modifiers,
        });
      }
    },
    { url, keyCode, modifiers }
  );

test("Cmd or Ctrl+S reaches the page, where Google's apps save, and Ctrl+Cmd+L, or Ctrl+Alt+D, shows the sidebar", async ({
  app,
  shell,
  standIn,
}) => {
  const isMacOS = process.platform === "darwin";
  const gmail = await findPage(app, standIn.url);

  await gmail.evaluate(() => {
    const seen: string[] = [];

    Reflect.set(globalThis, "seenKeys", seen);
    document.addEventListener("keydown", (event) => {
      if (event.metaKey || event.ctrlKey) {
        seen.push(event.key.toLowerCase());
      }
    });
  });
  await expectSidebar(app, shell, "hidden", 8);

  await pressInPage(app, standIn.url, "S", [isMacOS ? "meta" : "control"]);
  await expect
    .poll(() => gmail.evaluate(() => Reflect.get(globalThis, "seenKeys")))
    .toContain("s");
  await expectSidebar(app, shell, "hidden", 8);

  await pressInPage(
    app,
    standIn.url,
    isMacOS ? "L" : "D",
    isMacOS ? ["control", "meta"] : ["control", "alt"]
  );
  await expectSidebar(app, shell, "narrow", sidebarWidth("narrow", platform));
});

/** Whether the tab draws the links mark. */
const hasLinksMark = (tab: Locator) =>
  tab.evaluate(
    (element) => element.querySelector("[data-links-mark]") !== null
  );

test("the tab that opens its app's links is marked on a tile and a row, told in the tooltip and to screen readers, and Show the links mark off hides the mark at once while they still tell", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          {
            id: "c1",
            app: "calendar",
            url: standIn.calendarUrl,
            title: "Week",
            pinned: true,
            openAtLaunch: false,
            opensLinks: true,
          },
          { id: "c2", app: "calendar", url: standIn.calendarUrl, title: "" },
          {
            id: "d",
            app: "drive",
            url: standIn.driveUrl,
            title: DRIVE_TITLE,
            opensLinks: true,
          },
        ],
        selectedTabId: "d",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const tabs = shell.getByRole("tablist", { name: "Tabs" });
  const tile = tabs.getByRole("tab", { name: "Week", exact: true });
  const row = tabs.getByRole("tab", { name: DRIVE_TITLE, exact: true });

  await findPage(app, standIn.driveUrl);
  await shell.getByRole("button", { name: "Expand sidebar" }).click();
  await expectSidebar(app, shell, "wide", 224);
  await expect(tile).toHaveAttribute(
    "title",
    "Week · opens Calendar links · asleep"
  );
  await expect(tile).toHaveAccessibleDescription(
    "Week · opens Calendar links · asleep"
  );
  await expect(row).toHaveAccessibleDescription("Opens Drive links");
  await expect.poll(() => hasLinksMark(tile)).toBe(true);
  await expect.poll(() => hasLinksMark(row)).toBe(true);
  expect(
    await hasLinksMark(tabs.getByRole("tab", { name: STAND_IN_TITLE }))
  ).toBe(false);

  await app.evaluate(async () => {
    const settings = Reflect.get(globalThis, "meruTestSettings") as {
      set: (key: string, value: unknown) => Promise<void>;
    };

    await settings.set("showLinksMark", false);
  });

  await expect.poll(() => hasLinksMark(tile)).toBe(false);
  await expect.poll(() => hasLinksMark(row)).toBe(false);
  await expect(tile).toHaveAttribute(
    "title",
    "Week · opens Calendar links · asleep"
  );
  await expect(row).toHaveAccessibleDescription("Opens Drive links");
});
