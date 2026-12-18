import { writeFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication, Page } from "@playwright/test";

import {
  clickMenuItem,
  expect,
  findPage,
  readMenuItem,
  readState,
  readViews,
  test,
  writeSettings,
  writeState,
  shownLabel,
} from "./lib/app.ts";
import { gmailOf, seedProfiles } from "./lib/settings.ts";
import {
  COMPOSES_OPENED,
  COMPOSE_OPENED,
  POPOUT_PATH,
} from "./lib/stand-in.ts";

const menuItem = (app: ElectronApplication, id: string) =>
  app
    .evaluate(({ Menu }, itemId) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById(itemId);

      return item && { enabled: item.enabled, label: item.label };
    }, id)
    .then((item) => item && { ...item, label: shownLabel(item.label) });

/** The ids of the menu's items that run a saved search, in order. */
const savedSearchItems = (app: ElectronApplication) =>
  app.evaluate(({ Menu }) => {
    const ids: string[] = [];
    const walk = (menu: Electron.Menu | null | undefined) => {
      for (const item of menu?.items ?? []) {
        // An item made without an id has none.
        if ((item.id as string | undefined)?.startsWith("savedSearch.open.")) {
          ids.push(item.id);
        }

        walk(item.submenu);
      }
    };

    walk(Menu.getApplicationMenu());

    return ids;
  });

/** The first profile's saved searches as the file holds them. */
const readSaved = async (userDataDir: string) => {
  const { profiles } = await readState<{
    profiles: { savedSearches?: unknown }[];
  }>(userDataDir);

  return profiles[0]?.savedSearches;
};

const outline = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).outlineColor);

/** Marks the page's document, so a reload, which makes a new one, shows. */
const markDocument = (view: Page) =>
  view.evaluate(() => {
    Reflect.set(window, "meruTestMark", true);
  });

const isSameDocument = (view: Page) =>
  view.evaluate(() => Reflect.get(window, "meruTestMark") === true);

const hashOf = (view: Page) => view.evaluate(() => location.hash);

/**
 * From main, once the page writer has been idle past its 1,000 ms interval,
 * moves Gmail's page to `from`, which the writer then saves at once, and
 * then to `to`, and says whether Save Current Search came to be `enabled`
 * within 900 ms and how many milliseconds after the move to `to` it did. The
 * writer saves `to` only about a second after `from`, so a menu that reads
 * state's URL takes that second.
 */
const timeSaveAfter = (
  app: ElectronApplication,
  url: string,
  move: { from: string; to: string; enabled: boolean }
) =>
  app.evaluate(
    async ({ Menu, webContents }, { pageUrl, from, to, enabled }) => {
      const { setTimeout: wait } = process.getBuiltinModule(
        "node:timers/promises"
      );
      const view = webContents
        .getAllWebContents()
        .find((candidate) => candidate.getURL().startsWith(pageUrl));

      if (!view) {
        throw new Error("No Gmail page");
      }

      const saveEnabled = () =>
        Menu.getApplicationMenu()?.getMenuItemById("savedSearch.save")
          ?.enabled === true;
      const moveTo = (hash: string) =>
        view.executeJavaScript(`location.hash = ${JSON.stringify(hash)}`);

      await wait(1100);
      await moveTo(from);

      const settled = Date.now() + 2000;

      while (
        (saveEnabled() === enabled || !view.getURL().endsWith(from)) &&
        Date.now() < settled
      ) {
        // oxlint-disable-next-line no-await-in-loop -- one look after another
        await wait(10);
      }

      const before = saveEnabled();
      const start = Date.now();

      await moveTo(to);

      while (saveEnabled() !== enabled && Date.now() - start < 900) {
        // oxlint-disable-next-line no-await-in-loop -- one look after another
        await wait(10);
      }

      return { before, after: saveEnabled(), elapsed: Date.now() - start };
    },
    { pageUrl: url, ...move }
  );

test("Compose and Gmail Settings move the open page by its hash, never loading it again", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);

  await markDocument(view);
  await clickMenuItem(app, "gmail.settings");
  await expect.poll(() => hashOf(view)).toBe("#settings");

  // Compose waits for the page to report Gmail shown.
  await expect
    .poll(() => menuItem(app, "gmail.compose"), { timeout: 15_000 })
    .toStrictEqual({ enabled: true, label: "Compose" });
  await clickMenuItem(app, "gmail.compose");
  await expect.poll(() => hashOf(view)).toBe("#compose");
  expect(await isSameDocument(view)).toBeTruthy();
  // With Compose in a new window off, Gmail docks it.
  await expect(
    view.getByRole("list", { name: COMPOSES_OPENED }).getByRole("listitem")
  ).toHaveText([COMPOSE_OPENED.docked]);
  expect(
    app.windows().filter((page) => page.url().includes(POPOUT_PATH))
  ).toHaveLength(0);
  expect(await menuItem(app, "gmail.settings")).toStrictEqual({
    enabled: true,
    label: "Gmail Settings",
  });
});

test("with Compose in a new window on, Mail > Compose opens Gmail's pop-out and closes the unified inbox; it is disabled while Gmail's tab sleeps and enabled once the woken page shows Gmail", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seedProfiles(userDataDir, standIn, ["Home", "Work"]);
  await writeSettings(userDataDir, { openComposeInNewWindow: true });

  const app = await launchApp();
  const compose = () => readMenuItem(app, "gmail.compose");
  const popOuts = () =>
    app.windows().filter((page) => page.url().includes(POPOUT_PATH));

  await gmailOf(app, standIn, "home");
  await expect
    .poll(compose, { timeout: 15_000 })
    .toMatchObject({ enabled: true });

  await clickMenuItem(app, "inbox.toggle");
  await expect
    .poll(() => readMenuItem(app, "inbox.toggle"))
    .toMatchObject({ checked: true });

  await clickMenuItem(app, "gmail.compose");
  await expect.poll(() => popOuts().length).toBe(1);
  await expect
    .poll(() => readMenuItem(app, "inbox.toggle"))
    .toMatchObject({ checked: false });

  const view = await gmailOf(app, standIn, "home");

  expect(await hashOf(view)).toBe("");
  await expect(
    view.getByRole("list", { name: COMPOSES_OPENED }).getByRole("listitem")
  ).toHaveText([COMPOSE_OPENED.popOut]);

  await clickMenuItem(app, "tab.sleep");
  await expect.poll(compose).toMatchObject({ enabled: false });
  await clickMenuItem(app, "tab.sleep");
  await expect
    .poll(compose, { timeout: 15_000 })
    .toMatchObject({ enabled: true });
});

test("Gmail Settings shows Gmail's tab from another tab, loading Gmail at its settings when it had no page yet", async ({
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
          },
        ],
        selectedTabId: "c1",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();

  await findPage(app, standIn.calendarUrl);
  await clickMenuItem(app, "gmail.settings");

  const view = await findPage(app, standIn.url);

  await expect.poll(() => hashOf(view)).toBe("#settings");
  await expect
    .poll(async () => {
      const { views } = await readViews(app);

      return views
        .filter((candidate) => candidate.visible)
        .map((candidate) => candidate.url);
    })
    .toStrictEqual([`${standIn.url}#settings`]);
});

test("saves the search Gmail shows, quote and all, runs it from the menu exactly, and removes it", async ({
  app,
  standIn,
  userDataDir,
}) => {
  const view = await findPage(app, standIn.url);

  expect(await menuItem(app, "savedSearch.save")).toMatchObject({
    enabled: false,
  });

  // Spelled as Gmail spells its own search's hash.
  await view.evaluate(() => {
    location.hash = "#search/subject%3A%22out+of+office%22+%26+c%2B%2B";
  });
  await expect
    .poll(() => menuItem(app, "savedSearch.save"))
    .toMatchObject({ enabled: true });
  await clickMenuItem(app, "savedSearch.save");

  await expect
    .poll(() => readSaved(userDataDir))
    .toMatchObject([{ query: 'subject:"out of office" & c++' }]);
  await expect.poll(() => savedSearchItems(app)).toHaveLength(1);

  const [itemId = ""] = await savedSearchItems(app);

  expect(await menuItem(app, itemId)).toStrictEqual({
    enabled: true,
    // Windows and Linux read a lone & in a menu label as an access key.
    label:
      process.platform === "darwin"
        ? 'subject:"out of office" & c++'
        : 'subject:"out of office" && c++',
  });
  expect(await menuItem(app, "savedSearch.save")).toMatchObject({
    enabled: false,
  });

  await view.evaluate(() => {
    location.hash = "#inbox";
  });
  await markDocument(view);
  await clickMenuItem(app, itemId);

  await expect
    .poll(() => hashOf(view))
    .toBe("#search/subject%3A%22out%20of%20office%22%20%26%20c%2B%2B");
  expect(
    await view.evaluate(() =>
      decodeURIComponent(location.hash.slice("#search/".length))
    )
  ).toBe('subject:"out of office" & c++');
  expect(await isSameDocument(view)).toBeTruthy();

  await clickMenuItem(app, itemId.replace(".open.", ".remove."));

  await expect.poll(() => readSaved(userDataDir)).toStrictEqual([]);
  await expect.poll(() => savedSearchItems(app)).toStrictEqual([]);
});

test("Save Current Search is disabled as soon as Gmail's page leaves the search, not once the stored URL follows", async ({
  app,
  standIn,
}) => {
  await findPage(app, standIn.url);

  const timing = await timeSaveAfter(app, standIn.url, {
    from: "#search/a",
    to: "#inbox",
    enabled: false,
  });

  test.info().annotations.push({
    type: "elapsed",
    description: `${timing.elapsed} ms`,
  });
  expect(timing).toMatchObject({ before: true, after: false });
  expect(timing.elapsed).toBeLessThan(500);
});

test("Save Current Search is enabled as soon as Gmail's page shows a search, not once the stored URL follows", async ({
  app,
  standIn,
}) => {
  await findPage(app, standIn.url);

  const timing = await timeSaveAfter(app, standIn.url, {
    from: "#label/x",
    to: "#search/b",
    enabled: true,
  });

  test.info().annotations.push({
    type: "elapsed",
    description: `${timing.elapsed} ms`,
  });
  expect(timing).toMatchObject({ before: false, after: true });
  expect(timing.elapsed).toBeLessThan(500);
});

test("inserts the user styles file into Gmail's page alone, read again at each load", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const file = path.join(userDataDir, "gmail-user-styles.css");

  await writeFile(file, "body { outline: 3px solid rgb(1, 2, 3) !important; }");

  const app = await launchApp();
  const view = await findPage(app, standIn.url);
  const shell = await findPage(app, "meru-app:");

  await expect.poll(() => outline(view)).toBe("rgb(1, 2, 3)");
  expect(await outline(shell)).not.toBe("rgb(1, 2, 3)");

  await writeFile(file, "body { outline: 3px solid rgb(4, 5, 6) !important; }");
  await view.reload();
  await expect.poll(() => outline(view)).toBe("rgb(4, 5, 6)");
});

test("inserts a user styles file over 256 KB whole", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const padding = `/* ${"x".repeat(300 * 1024)} */\n`;

  // After the padding, so the rule applies only when the whole file does.
  await writeFile(
    path.join(userDataDir, "gmail-user-styles.css"),
    `${padding}body { outline: 3px solid rgb(7, 8, 9) !important; }`
  );

  const app = await launchApp();
  const view = await findPage(app, standIn.url);

  await expect.poll(() => outline(view)).toBe("rgb(7, 8, 9)");
});
