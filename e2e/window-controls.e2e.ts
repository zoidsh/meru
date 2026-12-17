import type { ElectronApplication, Page } from "@playwright/test";

import type { Platform } from "#core/platform.ts";
import { paletteColor } from "#core/profile-color.ts";
import { windowControlsColors } from "#core/shell-grey.ts";
import type { WindowControlsColors } from "#core/shell-grey.ts";
import { mainWindowMinimumSize, titlebarStart } from "#core/titlebar.ts";

import {
  SHELL_URL,
  clickMenuItem,
  expect,
  findPage,
  test,
  writeState,
} from "./lib/app.ts";
import { pressInPage } from "./lib/keys.ts";

const platform = process.platform as Platform;
const hasOverlay = platform !== "darwin";

/**
 * Whether the window controls overlay shows and where it leaves the
 * titlebar free, as Chromium gives it to the window's own page, read after
 * a whole frame has passed at the window's width.
 */
const readOverlay = (shell: Page) =>
  shell.evaluate(
    () =>
      // oxlint-disable-next-line promise/avoid-new -- a frame is only had by waiting for one
      new Promise<{ visible: boolean; left: number; right: number }>(
        (resolve) => {
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              // TypeScript's DOM types have no window controls overlay yet.
              const overlay = Reflect.get(
                navigator,
                "windowControlsOverlay"
              ) as
                | { visible: boolean; getTitlebarAreaRect: () => DOMRect }
                | undefined;
              // Without the overlay the rectangle is all zeros.
              const area = overlay?.visible
                ? overlay.getTitlebarAreaRect()
                : new DOMRect(0, 0, window.innerWidth, 0);

              resolve({
                visible: overlay?.visible ?? false,
                left: area.x,
                right: area.x + area.width,
              });
            })
          );
        }
      )
  );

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

  const bar = shell.getByRole("banner", { name: "Title bar" });
  const edges = async () => {
    const [first, last] = await Promise.all(
      [
        "Sidebar",
        process.platform === "darwin" ? "Do Not Disturb" : "Menu",
      ].map((name) =>
        bar.getByRole("button", { name, exact: true }).boundingBox()
      )
    );

    return [
      Math.round(first?.x ?? Number.NaN),
      Math.round((last?.x ?? Number.NaN) + (last?.width ?? 0)),
    ];
  };

  for (const width of [mainWindowMinimumSize(platform).width, 1000]) {
    // oxlint-disable-next-line no-await-in-loop -- one width after another
    await resize(app, width);

    // oxlint-disable-next-line no-await-in-loop -- one width after another
    const overlay = await readOverlay(shell);

    // The desktop decides the side on Linux, so either end may hold the
    // controls; macOS's traffic lights are no overlay.
    expect(overlay.visible, `${width}`).toBe(hasOverlay);

    if (hasOverlay) {
      expect(overlay.right - overlay.left, `${width}`).toBeLessThan(width);
    }

    // oxlint-disable-next-line no-await-in-loop -- one width after another
    expect(await edges(), `${width}`).toStrictEqual([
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
