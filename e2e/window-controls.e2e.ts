import type { ElectronApplication, Page } from "@playwright/test";

import type { Platform } from "#core/platform.ts";
import { paletteColor } from "#core/profile-color.ts";
import { windowControlsColors } from "#core/shell-grey.ts";
import type { WindowControlsColors } from "#core/shell-grey.ts";
import {
  mainWindowMinimumSize,
  ownWindowMinimumSize,
  titlebarStart,
} from "#core/titlebar.ts";

import {
  SHELL_URL,
  clickMenuItem,
  expect,
  findPage,
  test,
  writeSettings,
  writeState,
} from "./lib/app.ts";
import { pressInPage } from "./lib/keys.ts";
import { findTitlebar } from "./lib/own-window.ts";
import { openSection, openSettings } from "./lib/settings.ts";
import { readOverlay } from "./lib/window-controls.ts";

const platform = process.platform as Platform;
const hasOverlay = platform !== "darwin";

const readWindow = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow, nativeTheme }, shellUrl) => {
    const window = BrowserWindow.getAllWindows().find((candidate) =>
      candidate.webContents.getURL().startsWith(shellUrl)
    );

    return {
      bounds: window?.getBounds(),
      content: window?.getContentBounds(),
      menuBarVisible: window?.isMenuBarVisible(),
      isDark: nativeTheme.shouldUseDarkColors,
      controls: Reflect.get(globalThis, "meruTestWindowControls") as
        | WindowControlsColors
        | undefined,
    };
  }, SHELL_URL);

const resize = async (app: ElectronApplication, width: number) => {
  await app.evaluate(
    ({ BrowserWindow }, { next, shellUrl }) => {
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().startsWith(shellUrl))
        ?.setSize(next, 600);
    },
    { next: width, shellUrl: SHELL_URL }
  );
  await expect
    .poll(async () => {
      const { bounds } = await readWindow(app);

      return bounds?.width;
    })
    .toBe(width);
};

/** Where a titlebar's first and last buttons, the main window's by default, start and end. */
const edges = async (
  page: Page,
  names = ["Sidebar", platform === "darwin" ? "Do Not Disturb" : "Menu"]
) => {
  const bar = page.getByRole("banner", { name: "Title bar" });
  const [first, last] = await Promise.all(
    names.map((name) =>
      bar.getByRole("button", { name, exact: true }).boundingBox()
    )
  );

  return [
    Math.round(first?.x ?? Number.NaN),
    Math.round((last?.x ?? Number.NaN) + (last?.width ?? 0)),
  ];
};

const expected = (isDark: boolean, color: "blue" | "amber") => ({
  isDark,
  controls: windowControlsColors(isDark, paletteColor(color)),
});

const setTheme = (app: ElectronApplication, theme: string) =>
  app.evaluate(async (_electron, value) => {
    const settings = Reflect.get(globalThis, "meruTestSettings") as {
      set: (key: string, value: unknown) => Promise<void>;
    };

    await settings.set("theme", value);
  }, theme);

test("the main window has one title bar: off macOS the window controls sit over it, no system caption or menu bar above, and the titlebar's buttons keep 8px clear of them at the smallest width and wider; on macOS the traffic lights, as before", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "home",
        name: "Home",
        tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "home",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");

  await findPage(app, standIn.url);
  await expect(
    shell
      .getByRole("banner", { name: "Title bar" })
      .getByRole("button", { name: "Do Not Disturb", exact: true })
  ).toBeVisible();

  // Telling only on Windows, whose system caption took height from the
  // content; Xvfb has no window manager to draw a frame at all.
  const opened = await readWindow(app);

  expect(opened.content).toStrictEqual(opened.bounds);

  for (const width of [mainWindowMinimumSize(platform).width, 1000]) {
    // oxlint-disable-next-line no-await-in-loop -- one width after another
    await resize(app, width);

    // oxlint-disable-next-line no-await-in-loop -- one width after another
    const overlay = await readOverlay(shell);

    // The desktop decides the side on Linux, so either end may hold the
    // controls; macOS's traffic lights are no overlay.
    expect(overlay.visible, `${width}`).toBe(hasOverlay);

    if (hasOverlay) {
      // The width core counts in every window's minimum, read back from
      // the own window's, which adds nothing else to it.
      const controls =
        ownWindowMinimumSize(platform).width -
        ownWindowMinimumSize("darwin").width +
        (titlebarStart("darwin") - titlebarStart(platform));
      const free = width - (overlay.right - overlay.left);
      // Linux CI has read the whole width as free now and then: a second
      // read tells a rectangle Chromium corrects from one it keeps.
      const again =
        free === controls
          ? undefined
          : // oxlint-disable-next-line no-await-in-loop -- read only on a failure
            await readOverlay(shell);

      expect(free, `${width} ${JSON.stringify({ overlay, again })}`).toBe(
        controls
      );
    }

    // oxlint-disable-next-line no-await-in-loop -- one width after another
    expect(await edges(shell), `${width}`).toStrictEqual([
      overlay.left + titlebarStart(platform),
      overlay.right - 8,
    ]);
  }

  // Through the window's own input, as a person's Alt comes: a key the page
  // is sent over the DevTools protocol never reaches the menu bar.
  await pressInPage(app, SHELL_URL, { keyCode: "Alt", modifiers: [] });
  await readOverlay(shell);

  const { menuBarVisible } = await readWindow(app);

  expect(menuBarVisible).toBe(platform === "darwin");
});

test("off macOS the window controls take the frame's colours, following the selected profile and the theme", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  test.skip(!hasOverlay, "macOS has no window controls overlay");

  await writeState(userDataDir, {
    profiles: [
      {
        id: "home",
        name: "Home",
        color: "blue",
        tabs: [{ id: "h", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "h",
      },
      {
        id: "work",
        name: "Work",
        color: "amber",
        tabs: [{ id: "w", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "w",
      },
    ],
    selectedProfileId: "home",
  });

  const app = await launchApp();

  await findPage(app, "meru-app:");

  const painted = async () => {
    const { isDark, controls } = await readWindow(app);

    return { isDark, controls };
  };
  await setTheme(app, "light");
  await expect.poll(painted).toStrictEqual(expected(false, "blue"));

  await clickMenuItem(app, "profile.select.2");
  await expect.poll(painted).toStrictEqual(expected(false, "amber"));

  await setTheme(app, "dark");
  await expect.poll(painted).toStrictEqual(expected(true, "amber"));
});

const WINDOW_CONTROLS_DESCRIPTION =
  "Show the close, minimize and maximize buttons in the title bar. Automatic hides them on window managers that don't use them, such as i3 and sway.";

const openAppearance = async (app: ElectronApplication) => {
  const page = await openSettings(app);

  await openSection(page, "Appearance");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Appearance"
  );

  return page;
};

test("on Linux, Hide opens the main window, a tab's own window and Settings with no window controls, each titlebar running 8px from each edge, and Show brings them back at the next launch", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  test.skip(platform !== "linux", "the Window controls setting is Linux's");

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
            url: standIn.calendarUrl,
            title: "",
            ownWindow: true,
          },
        ],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "p",
  });
  await writeSettings(userDataDir, { linuxWindowControls: "hide" });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  // Reported before anything else, as every document of an own window must be.
  const titlebar = await findTitlebar(app);

  await resize(app, 1000);

  const hidden = await readOverlay(shell);

  expect(hidden.visible).toBeFalsy();
  await expect.poll(() => edges(shell)).toStrictEqual([8, 1000 - 8]);

  const own = await readOverlay(titlebar);

  expect(own.visible).toBeFalsy();
  await expect
    .poll(() => edges(titlebar, ["Back", "More options"]))
    .toStrictEqual([8, own.right - 8]);

  const page = await openAppearance(app);
  const settingsOverlay = await readOverlay(page);

  expect(settingsOverlay.visible).toBeFalsy();
  await expect
    .poll(async () => {
      const [, menuEnd] = await edges(page, ["Back", "Menu"]);

      return menuEnd;
    })
    .toBe(settingsOverlay.right - 8);

  const menu = page.getByRole("combobox", { name: "Window controls" });

  await expect(menu).toContainText("Hide");
  await expect(menu).toHaveAccessibleDescription(WINDOW_CONTROLS_DESCRIPTION);

  await menu.click();
  await expect(page.getByRole("option")).toHaveText([
    "Automatic",
    "Show",
    "Hide",
  ]);
  await page.getByRole("option", { name: "Show" }).click();
  await expect(menu).toHaveAccessibleDescription(
    `${WINDOW_CONTROLS_DESCRIPTION} Restart Meru to apply the change.`
  );

  // The overlay is set as a window opens, so this run keeps none.
  const stillHidden = await readOverlay(shell);

  expect(stillHidden.visible).toBeFalsy();

  await app.close();

  const again = await launchApp();
  const reopened = await findPage(again, "meru-app:");

  await findTitlebar(again);
  const shown = await readOverlay(reopened);

  expect(shown.visible).toBeTruthy();
  await expect
    .poll(() => edges(reopened))
    .toStrictEqual([shown.left + titlebarStart(platform), shown.right - 8]);

  const settings = await openAppearance(again);

  await expect(
    settings.getByRole("combobox", { name: "Window controls" })
  ).toHaveAccessibleDescription(WINDOW_CONTROLS_DESCRIPTION);
});

test("on Windows at 150% the window controls end on the titlebar's bottom, a pixel shorter restored, where Electron would draw them a pixel into the page, and the titlebar keeps its height and insets", async ({
  launchApp,
}) => {
  test.skip(platform !== "win32", "the overlay's rounding is Windows' alone");

  const app = await launchApp({}, ["--force-device-scale-factor=1.5"]);
  const shell = await findPage(app, "meru-app:");
  const setMaximized = (maximized: boolean) =>
    app.evaluate(
      ({ BrowserWindow }, { value, shellUrl }) => {
        const window = BrowserWindow.getAllWindows().find((candidate) =>
          candidate.webContents.getURL().startsWith(shellUrl)
        );

        if (value) {
          window?.maximize();
        } else {
          window?.unmaximize();
        }
      },
      { value: maximized, shellUrl: SHELL_URL }
    );
  const titlebar = shell.getByRole("banner", { name: "Title bar" });
  const overlayHeight = async () => {
    const { height } = await readOverlay(shell);

    return height;
  };

  for (const [maximized, height] of [
    [false, 39],
    [true, 40],
    [false, 39],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one state after another
    await setMaximized(maximized);
    // oxlint-disable-next-line no-await-in-loop -- one state after another
    await expect.poll(overlayHeight, `${maximized}`).toBe(height);

    // oxlint-disable-next-line no-await-in-loop -- one state after another
    const overlay = await readOverlay(shell);

    // oxlint-disable-next-line no-await-in-loop -- one state after another
    const box = await titlebar.boundingBox();

    expect(box?.height, `${maximized}`).toBe(40);
    // oxlint-disable-next-line no-await-in-loop -- one state after another
    await expect
      .poll(() => edges(shell), `${maximized}`)
      .toStrictEqual([
        overlay.left + titlebarStart(platform),
        overlay.right - 8,
      ]);
  }
});

test("on macOS and Windows, Appearance has no Window controls row", async ({
  app,
}) => {
  test.skip(platform === "linux", "Linux has the row");

  const page = await openAppearance(app);

  await expect(page.getByRole("combobox", { name: "Theme" })).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Window controls" })
  ).toHaveCount(0);
});
