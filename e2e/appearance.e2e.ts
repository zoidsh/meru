import { readFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication, Page } from "@playwright/test";

import { paletteColor } from "#core/profile-color.ts";
import { SHELL_GREY, windowBackground } from "#core/shell-grey.ts";

import {
  SHELL_URL,
  clickMenuItem,
  expect,
  findOverlayDocument,
  findPage,
  readState,
  test,
  writeSettings,
  writeState,
} from "./lib/app.ts";
import { findTitlebar } from "./lib/own-window.ts";
import {
  openSection,
  openSettings,
  seedProfiles,
  switchNamed,
} from "./lib/settings.ts";
import {
  THEMES,
  emulateTheme,
  onlyWithShots,
  shootWindow,
  shotPath,
} from "./lib/shots.ts";
import type { Theme } from "./lib/shots.ts";

/** `settings.json` as the app wrote it. */
const readSettings = async (userDataDir: string) =>
  JSON.parse(
    await readFile(path.join(userDataDir, "settings.json"), "utf-8")
  ) as Record<string, unknown>;

const setSetting = (app: ElectronApplication, key: string, value: unknown) =>
  app.evaluate(
    async (_electron, change) => {
      const settings = Reflect.get(globalThis, "meruTestSettings") as {
        set: (key: string, value: unknown) => Promise<void>;
      };

      await settings.set(change.key, change.value);
    },
    { key, value }
  );

/**
 * The theme Meru gave Electron and each window's own colour. Playwright
 * emulates the light scheme in every page, so the pages' own media query
 * says nothing here.
 */
/**
 * The main window's own colour, its first profile's tonal frame, and the
 * Settings window's, which no profile tints, sorted as `readTheme` sorts them.
 */
const windowColors = (dark: boolean, settings = true) =>
  [
    windowBackground(dark, paletteColor("blue")),
    ...(settings ? [dark ? SHELL_GREY.dark : SHELL_GREY.light] : []),
  ].toSorted();

const readTheme = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow, nativeTheme }) => ({
    source: nativeTheme.themeSource,
    dark: nativeTheme.shouldUseDarkColors,
    windows: BrowserWindow.getAllWindows()
      .map((window) => window.getBackgroundColor().toLowerCase())
      .toSorted(),
  }));

/**
 * The titlebar's background as drawn, red, green and blue: a computed
 * `color-mix` stays in its mixing space, so a canvas converts it.
 */
const titlebarRgb = (shell: Page) =>
  shell.getByRole("banner", { name: "Title bar" }).evaluate((element) => {
    const context = document.createElement("canvas").getContext("2d");

    if (!context) {
      throw new Error("No 2D canvas");
    }

    context.fillStyle = getComputedStyle(element).backgroundColor;
    context.fillRect(0, 0, 1, 1);

    const [red = 0, green = 0, blue = 0] = context.getImageData(
      0,
      0,
      1,
      1
    ).data;

    return [red, green, blue];
  });

test("Tint with profile color off leaves the title bar the plain shell grey, and on gives it the profile's blue again", async ({
  app,
}) => {
  const shell = await findPage(app, SHELL_URL);
  const leansBlue = async () => {
    const [red = 0, , blue = 0] = await titlebarRgb(shell);

    return blue > red;
  };

  await expect.poll(leansBlue).toBeTruthy();

  await setSetting(app, "profileTint", false);
  // The light shell grey, `#ebebeb`, under Playwright's light scheme.
  await expect.poll(() => titlebarRgb(shell)).toStrictEqual([235, 235, 235]);

  await setSetting(app, "profileTint", true);
  await expect.poll(leansBlue).toBeTruthy();
});

test("each title bar button switch hides and returns its button, its command still working", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seedProfiles(userDataDir, standIn, ["Home", "Work"]);

  const app = await launchApp();
  const shell = await findPage(app, SHELL_URL);
  const overlay = await findOverlayDocument(app);
  const titlebar = shell.getByRole("banner", { name: "Title bar" });

  // New tab shows only while the sidebar is hidden, as it is for one tab.
  await expect(shell.getByRole("tablist", { name: "Tabs" })).toHaveCount(0);

  for (const [key, name, command] of [
    ["titlebarNewTab", "New tab", "app.open"],
    ["titlebarUnifiedInbox", "Unified inbox", "inbox.toggle"],
    ["titlebarSavedSearches", "Saved searches", "savedSearches.toggle"],
    ["titlebarDownloads", "Downloads", "downloads.toggle"],
  ] as const) {
    const button = titlebar.getByRole("button", { name, exact: true });

    // oxlint-disable-next-line no-await-in-loop -- one button after another
    await expect(button).toBeVisible();
    // oxlint-disable-next-line no-await-in-loop -- one button after another
    await setSetting(app, key, false);
    // oxlint-disable-next-line no-await-in-loop -- one button after another
    await expect(button).toHaveCount(0);

    // oxlint-disable-next-line no-await-in-loop -- one button after another
    await clickMenuItem(app, command);
    // oxlint-disable-next-line no-await-in-loop -- one button after another
    await expect(overlay.getByRole("dialog")).toBeVisible();
    // oxlint-disable-next-line no-await-in-loop -- one button after another
    await clickMenuItem(app, command);
    // oxlint-disable-next-line no-await-in-loop -- one button after another
    await expect(overlay.getByRole("dialog")).toHaveCount(0);

    // oxlint-disable-next-line no-await-in-loop -- one button after another
    await setSetting(app, key, true);
    // oxlint-disable-next-line no-await-in-loop -- one button after another
    await expect(button).toBeVisible();
  }
});

test("the Downloads switch hides the button in a tab's own window too, the only one of the switches' buttons its title bar has", async ({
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
          { id: "c", app: "calendar", url: standIn.calendarUrl, title: "" },
        ],
        selectedTabId: "c",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();

  await findPage(app, standIn.calendarUrl);
  await clickMenuItem(app, "tab.moveToNewWindow");

  const ownTitlebar = await findTitlebar(app);
  const titlebar = ownTitlebar.getByRole("banner", { name: "Title bar" });
  const downloads = titlebar.getByRole("button", {
    name: "Downloads",
    exact: true,
  });

  await expect(downloads).toBeVisible();

  const buttons = await titlebar.getByRole("button").count();

  for (const key of [
    "titlebarNewTab",
    "titlebarUnifiedInbox",
    "titlebarSavedSearches",
    "titlebarDoNotDisturb",
    "titlebarDownloads",
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- one switch after another
    await setSetting(app, key, false);
  }

  await expect(downloads).toHaveCount(0);
  await expect(titlebar.getByRole("button")).toHaveCount(buttons - 1);

  await setSetting(app, "titlebarDownloads", true);
  await expect(downloads).toBeVisible();
});

test("the Do Not Disturb switch hides the moon only while Do Not Disturb is off, and never changes Do Not Disturb", async ({
  app,
  userDataDir,
}) => {
  const shell = await findPage(app, SHELL_URL);
  const settings = await openSettings(app);
  const row = settings.getByRole("switch", { name: "Do Not Disturb" });
  const moon = shell
    .getByRole("banner", { name: "Title bar" })
    .getByRole("button", { name: /^Do Not Disturb/u });
  const stored = async () => {
    const { doNotDisturb } = await readState<{ doNotDisturb?: unknown }>(
      userDataDir
    );

    return doNotDisturb;
  };

  await expect(moon).toBeVisible();
  await setSetting(app, "titlebarDoNotDisturb", false);
  await expect(moon).toHaveCount(0);
  expect(await stored()).toBeUndefined();

  await row.click();
  await expect(moon).toBeVisible();
  await expect.poll(stored).toStrictEqual({ until: null });

  await setSetting(app, "titlebarDoNotDisturb", true);
  await setSetting(app, "titlebarDoNotDisturb", false);
  await expect(moon).toBeVisible();
  expect(await stored()).toStrictEqual({ until: null });

  await row.click();
  await expect(moon).toHaveCount(0);
  await expect.poll(stored).toBeUndefined();
});

test.describe("Theme", () => {
  test("a stored theme is Meru's before its window is made", async ({
    launchApp,
    userDataDir,
  }) => {
    await writeSettings(userDataDir, { theme: "dark" });

    const app = await launchApp();

    await findPage(app, "meru-app:");

    expect(await readTheme(app)).toStrictEqual({
      source: "dark",
      dark: true,
      windows: windowColors(true, false),
    });
  });

  test("a change applies at once to the main window and Settings, and System follows the system again", async ({
    app,
  }) => {
    await openSettings(app);

    await setSetting(app, "theme", "dark");
    await expect
      .poll(() => readTheme(app))
      .toStrictEqual({
        source: "dark",
        dark: true,
        windows: windowColors(true),
      });

    await setSetting(app, "theme", "light");
    await expect
      .poll(() => readTheme(app))
      .toStrictEqual({
        source: "light",
        dark: false,
        windows: windowColors(false),
      });

    await setSetting(app, "theme", "system");
    await expect
      .poll(async () => {
        const { source } = await readTheme(app);

        return source;
      })
      .toBe("system");
  });
});

const openAppearance = async (app: ElectronApplication) => {
  const page = await openSettings(app);

  await openSection(page, "Appearance");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Appearance"
  );

  return page;
};

const themeMenu = (page: Page) => page.getByRole("combobox", { name: "Theme" });

const BUTTONS = [
  "New tab",
  "Unified inbox",
  "Saved searches",
  "Downloads",
  "Do Not Disturb",
] as const;

test.describe("the Appearance page", () => {
  test("is second in the sidebar, after General and before Menu Bar & Dock, with no scopes, its title bar switches in the title bar's order", async ({
    app,
  }) => {
    const page = await openAppearance(app);
    const sections = page.getByRole("navigation", {
      name: "Settings sections",
    });

    await expect(sections.getByRole("button").nth(1)).toHaveText("Appearance");
    await expect(sections.getByRole("button").nth(2)).toHaveText(
      process.platform === "darwin" ? "Menu Bar & Dock" : "Tray & Taskbar"
    );
    await expect(page.getByRole("tablist")).toHaveCount(0);
    await expect(
      page.getByRole("group", { name: "Title bar buttons" })
    ).toBeVisible();
    const switches = page
      .getByRole("group", { name: "Title bar buttons" })
      .getByRole("switch");

    await expect(switches).toHaveCount(BUTTONS.length);

    for (const [index, name] of BUTTONS.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- one switch after another
      await expect(switches.nth(index)).toHaveAccessibleName(name);
    }

    await expect(
      switchNamed(page, "Saved searches")
    ).toHaveAccessibleDescription("Shows only when Gmail is open.");
  });

  test("Theme changes the Settings window and the main window", async ({
    app,
  }) => {
    const page = await openAppearance(app);

    await expect(themeMenu(page)).toContainText("System");
    await themeMenu(page).click();
    await page.getByRole("option", { name: "Dark" }).click();

    await expect(themeMenu(page)).toContainText("Dark");
    await expect
      .poll(() => readTheme(app))
      .toStrictEqual({
        source: "dark",
        dark: true,
        windows: windowColors(true),
      });

    await themeMenu(page).click();
    await page.getByRole("option", { name: "System" }).click();
    await expect
      .poll(async () => {
        const { source } = await readTheme(app);

        return source;
      })
      .toBe("system");
  });

  test("Tint with profile color turns the tint off and on in the main window", async ({
    app,
  }) => {
    const shell = await findPage(app, SHELL_URL);
    const page = await openAppearance(app);
    const tint = switchNamed(page, "Tint with profile color");

    await expect(tint).toBeChecked();
    await tint.click();
    await expect.poll(() => titlebarRgb(shell)).toStrictEqual([235, 235, 235]);

    await tint.click();
    await expect
      .poll(async () => {
        const [red = 0, , blue = 0] = await titlebarRgb(shell);

        return blue > red;
      })
      .toBeTruthy();
  });

  test("each title bar switch hides its button, and the page's values survive a relaunch", async ({
    launchApp,
    standIn,
    userDataDir,
  }) => {
    await seedProfiles(userDataDir, standIn, ["Home", "Work"]);

    const app = await launchApp();
    const shell = await findPage(app, SHELL_URL);
    const titlebar = shell.getByRole("banner", { name: "Title bar" });
    const page = await openAppearance(app);

    for (const name of BUTTONS) {
      const button = titlebar.getByRole("button", { name, exact: true });

      // oxlint-disable-next-line no-await-in-loop -- one switch after another
      await expect(button).toBeVisible();
      // oxlint-disable-next-line no-await-in-loop -- one switch after another
      await switchNamed(page, name).click();
      // oxlint-disable-next-line no-await-in-loop -- one switch after another
      await expect(button).toHaveCount(0);
    }

    await themeMenu(page).click();
    await page.getByRole("option", { name: "Light" }).click();
    await switchNamed(page, "Tint with profile color").click();
    await expect
      .poll(async () => {
        const { theme, profileTint, titlebarDoNotDisturb } =
          await readSettings(userDataDir);

        return [theme, profileTint, titlebarDoNotDisturb];
      })
      .toStrictEqual(["light", false, false]);

    await app.close();

    const again = await launchApp();
    const reopened = await openAppearance(again);

    await expect(themeMenu(reopened)).toContainText("Light");
    await expect(
      switchNamed(reopened, "Tint with profile color")
    ).not.toBeChecked();

    for (const name of BUTTONS) {
      // oxlint-disable-next-line no-await-in-loop -- one switch after another
      await expect(switchNamed(reopened, name)).not.toBeChecked();
    }

    const shellAgain = await findPage(again, SHELL_URL);

    await expect(
      shellAgain
        .getByRole("banner", { name: "Title bar" })
        .getByRole("button", { name: "Downloads" })
    ).toHaveCount(0);
  });
});

test.describe("shots", () => {
  test.beforeEach(onlyWithShots);

  test("the page top and bottom, the main window with the tint off and the title bar with every button hidden, light and dark", async ({
    launchApp,
    standIn,
    userDataDir,
  }) => {
    await seedProfiles(userDataDir, standIn, ["Home", "Work"]);

    const app = await launchApp();
    const shell = await findPage(app, SHELL_URL);
    const titlebar = shell.getByRole("banner", { name: "Title bar" });
    const page = await openAppearance(app);
    const each = async (shoot: (scheme: Theme) => Promise<unknown>) => {
      for (const scheme of THEMES) {
        // oxlint-disable-next-line no-await-in-loop -- one theme at a time
        await emulateTheme(app, scheme);
        // oxlint-disable-next-line no-await-in-loop -- one after another
        await shoot(scheme);
      }
    };

    await each((scheme) =>
      page.screenshot({ path: shotPath("settings-appearance", scheme) })
    );
    await switchNamed(page, "Do Not Disturb").scrollIntoViewIfNeeded();
    await each((scheme) =>
      page.screenshot({ path: shotPath("settings-appearance-bottom", scheme) })
    );

    await switchNamed(page, "Tint with profile color").click();
    // A plain grey, whichever scheme the last shot left.
    await expect
      .poll(async () => {
        const [red, green, blue] = await titlebarRgb(shell);

        return red === green && green === blue;
      })
      .toBeTruthy();
    await each((scheme) =>
      shootWindow(app, shell, shotPath("appearance-tint-off", scheme))
    );

    for (const name of BUTTONS) {
      // oxlint-disable-next-line no-await-in-loop -- one switch after another
      await switchNamed(page, name).click();
    }

    await expect(
      titlebar.getByRole("button", { name: "Downloads" })
    ).toHaveCount(0);
    await each((scheme) =>
      titlebar.screenshot({
        path: shotPath("appearance-titlebar-buttons-hidden", scheme),
      })
    );
  });
});

test("Show unread badges off disables the rows that show a count outside the window, saying why, and on gives them back with their values", async ({
  launchApp,
  userDataDir,
}) => {
  await writeSettings(userDataDir, { tray: true, trayJumpsToUnread: true });

  const app = await launchApp();
  const page = await openSettings(app);
  const isMacOS = process.platform === "darwin";
  const offReason = "Turn on Show unread badges in Appearance first.";
  const badges = switchNamed(page, "Show unread badges");

  await openSection(page, "Appearance");
  await expect(badges).toBeChecked();
  await expect(badges).toHaveAccessibleDescription(
    isMacOS
      ? "Shows unread counts in the title bar, the sidebar, the menu bar and on the Dock icon."
      : "Shows unread counts in the title bar, the sidebar, the system tray and on the app icon."
  );
  await badges.click();
  await expect
    .poll(async () => {
      const stored = await readSettings(userDataDir);

      return stored.unreadBadges;
    })
    .toBe(false);

  const dependents = [
    ["Notifications", "Show unread count"],
    [isMacOS ? "Menu Bar & Dock" : "Tray & Taskbar", "Jump to unread mail"],
    ...(isMacOS ? [["Menu Bar & Dock", "Show unread count"]] : []),
  ] as const;

  for (const [section, name] of dependents) {
    // oxlint-disable-next-line no-await-in-loop -- one page after another
    await openSection(page, section);
    // oxlint-disable-next-line no-await-in-loop -- one page after another
    await expect(switchNamed(page, name)).toBeDisabled();
    // oxlint-disable-next-line no-await-in-loop -- one page after another
    await expect(switchNamed(page, name)).toBeChecked();
    // oxlint-disable-next-line no-await-in-loop -- one page after another
    await expect(switchNamed(page, name)).toHaveAccessibleDescription(
      offReason
    );
  }

  await openSection(page, "Appearance");
  await badges.click();

  for (const [section, name] of dependents) {
    // oxlint-disable-next-line no-await-in-loop -- one page after another
    await openSection(page, section);
    // oxlint-disable-next-line no-await-in-loop -- one page after another
    await expect(switchNamed(page, name)).toBeEnabled();
    // oxlint-disable-next-line no-await-in-loop -- one page after another
    await expect(switchNamed(page, name)).toBeChecked();
  }
});
