import type { ElectronApplication, Locator } from "@playwright/test";

import type { Platform } from "#core/platform.ts";
import { paletteColor } from "#core/profile-color.ts";
import { windowControlsColors } from "#core/shell-grey.ts";
import type { WindowControlsColors } from "#core/shell-grey.ts";
import { ownWindowMinimumSize, titlebarStart } from "#core/titlebar.ts";

import {
  contextMenuCount,
  expect,
  findPage,
  openContextMenu,
  test,
  writeState,
  shownLabel,
} from "./lib/app.ts";
import { pressInPage } from "./lib/keys.ts";
import { findTitlebar } from "./lib/own-window.ts";
import { SETTINGS_URL, openSettings } from "./lib/settings.ts";
import { readOverlay } from "./lib/window-controls.ts";

const platform = process.platform as Platform;
const hasOverlay = platform !== "darwin";

/** The application menu's menus, which More options and Menu hold off macOS. */
const APPLICATION_MENUS = ["Edit", "View", "Mail", "Tabs", "Window"];

/**
 * The window controls' width at the titlebar's height, as core counts it
 * in the own window's minimum, so a wrong constant there fails here.
 */
const counted = (target: Exclude<Platform, "darwin">) =>
  ownWindowMinimumSize(target).width -
  ownWindowMinimumSize("darwin").width +
  (titlebarStart("darwin") - titlebarStart(target));

/** A window of Meru's other than the main one: the tab's own, or Settings. */
const readWindow = (
  app: ElectronApplication,
  which: { ownWindow: true } | { url: string }
) =>
  app.evaluate(({ BaseWindow, BrowserWindow, nativeTheme }, wanted) => {
    const window = BaseWindow.getAllWindows().find((candidate) =>
      "url" in wanted
        ? candidate instanceof BrowserWindow &&
          candidate.webContents.getURL().startsWith(wanted.url)
        : !(candidate instanceof BrowserWindow)
    );
    const painted = Reflect.get(globalThis, "meruTestWindowControlsOf") as
      | Record<number, WindowControlsColors>
      | undefined;

    return {
      id: window?.id,
      bounds: window?.getBounds(),
      content: window?.getContentBounds(),
      minimum: window?.getMinimumSize(),
      isDark: nativeTheme.shouldUseDarkColors,
      controls: window && painted?.[window.id],
    };
  }, which);

const setTheme = (app: ElectronApplication, theme: string) =>
  app.evaluate(async (_electron, value) => {
    const settings = Reflect.get(globalThis, "meruTestSettings") as {
      set: (key: string, value: unknown) => Promise<void>;
    };

    await settings.set("theme", value);
  }, theme);

const cornerUnder = async (button: Locator) => {
  const box = await button.boundingBox();

  return {
    x: Math.round(box?.x ?? Number.NaN),
    y: Math.round((box?.y ?? Number.NaN) + (box?.height ?? 0)),
  };
};

const edgeOf = async (button: Locator, side: "left" | "right") => {
  const box = await button.boundingBox();

  return Math.round(
    (box?.x ?? Number.NaN) + (side === "right" ? (box?.width ?? 0) : 0)
  );
};

test("a tab's own window has one title bar: off macOS the window controls sit over it in its profile's colours, its buttons keep 8px clear of them at its smallest width, More options ends with the application menu and F10 in its page opens it there; macOS as before", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        color: "blue",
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

  const app = await launchApp();

  await findPage(app, "meru-app:");

  const titlebar = await findTitlebar(app);

  await findPage(app, standIn.calendarUrl);

  const bar = titlebar.getByRole("banner", { name: "Title bar" });
  const more = bar.getByRole("button", { name: "More options" });
  const back = bar.getByRole("button", { name: "Back" });

  await expect(more).toBeVisible();

  const opened = await readWindow(app, { ownWindow: true });

  // Telling only on Windows, whose system caption took height from the
  // content; Xvfb has no window manager to draw a frame at all.
  expect(opened.content).toStrictEqual(opened.bounds);
  expect(opened.minimum).toStrictEqual([
    ownWindowMinimumSize(platform).width,
    ownWindowMinimumSize(platform).height,
  ]);

  await app.evaluate(({ BaseWindow, BrowserWindow }, width) => {
    BaseWindow.getAllWindows()
      .find((window) => !(window instanceof BrowserWindow))
      ?.setSize(width, 600);
  }, ownWindowMinimumSize(platform).width);
  await expect
    .poll(async () => {
      const { bounds } = await readWindow(app, { ownWindow: true });

      return bounds?.width;
    })
    .toBe(ownWindowMinimumSize(platform).width);

  const overlay = await readOverlay(titlebar);

  expect(overlay.visible).toBe(hasOverlay);

  if (hasOverlay) {
    // Windows' three buttons, and Linux's GTK default under Xvfb.
    expect(
      ownWindowMinimumSize(platform).width - (overlay.right - overlay.left)
    ).toBe(counted(platform));
  }

  await expect
    .poll(async () => [await edgeOf(back, "left"), await edgeOf(more, "right")])
    .toStrictEqual([overlay.left + titlebarStart(platform), overlay.right - 8]);

  const options = await openContextMenu(app, () => more.click());

  expect(options.windowId).toBe(opened.id);
  expect(options.items).toStrictEqual([
    "Move to Main Window CommandOrControl+Shift+M",
    "Copy URL",
    "Open in Default Browser",
    ...(hasOverlay ? ["—", ...(await applicationMenuLabels(app))] : []),
  ]);

  const f10 = { keyCode: "F10", modifiers: [] };

  if (!hasOverlay) {
    const before = await contextMenuCount(app);

    await pressInPage(app, standIn.calendarUrl, f10);
    await titlebar.evaluate(
      () =>
        // oxlint-disable-next-line promise/avoid-new -- a frame is only had by waiting for one
        new Promise((resolve) => {
          requestAnimationFrame(resolve);
        })
    );
    expect(await contextMenuCount(app)).toBe(before);

    return;
  }

  const byKey = await openContextMenu(app, () =>
    pressInPage(app, standIn.calendarUrl, f10)
  );

  expect([byKey.windowId, byKey.at]).toStrictEqual([
    opened.id,
    await cornerUnder(more),
  ]);
  expect(byKey.items).toStrictEqual(options.items);

  const painted = async () => {
    const { isDark, controls } = await readWindow(app, { ownWindow: true });

    return { isDark, controls };
  };

  await setTheme(app, "light");
  await expect.poll(painted).toStrictEqual({
    isDark: false,
    controls: windowControlsColors(false, paletteColor("blue")),
  });
  await setTheme(app, "dark");
  await expect.poll(painted).toStrictEqual({
    isDark: true,
    controls: windowControlsColors(true, paletteColor("blue")),
  });
});

/** The application menu's top-level labels, as a captured menu lists them. */
const applicationMenuLabels = (app: ElectronApplication) =>
  app
    .evaluate(({ Menu }) =>
      (Menu.getApplicationMenu()?.items ?? []).map((item) => item.label)
    )
    .then((labels) => labels.map(shownLabel));

test("Settings has one title bar: off macOS the window controls sit over it in the untinted frame's colours and its last button, Menu, not a tab stop, pops up the application menu under itself, as a bare tap of Alt does; macOS draws no Menu", async ({
  launchApp,
}) => {
  const app = await launchApp();
  const page = await openSettings(app);
  const bar = page.getByRole("banner", { name: "Title bar" });
  const menu = bar.getByRole("button", { name: "Menu" });
  const window = await readWindow(app, { url: SETTINGS_URL });
  const overlay = await readOverlay(page);

  expect(window.content).toStrictEqual(window.bounds);
  expect(overlay.visible).toBe(hasOverlay);

  if (!hasOverlay) {
    await expect(bar.getByRole("button", { name: "Back" })).toBeVisible();
    await expect(menu).toHaveCount(0);

    return;
  }

  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute("tabindex", "-1");
  expect(await edgeOf(menu, "right")).toBe(overlay.right - 8);

  const corner = await cornerUnder(menu);
  const clicked = await openContextMenu(app, () => menu.click());

  expect([clicked.windowId, clicked.at]).toStrictEqual([window.id, corner]);
  expect(clicked.items).toStrictEqual(
    expect.arrayContaining(APPLICATION_MENUS)
  );

  const tapped = await openContextMenu(app, () =>
    pressInPage(app, SETTINGS_URL, { keyCode: "Alt", modifiers: [] })
  );

  expect([tapped.windowId, tapped.at]).toStrictEqual([window.id, corner]);

  const painted = async () => {
    const { isDark, controls } = await readWindow(app, { url: SETTINGS_URL });

    return { isDark, controls };
  };

  await setTheme(app, "dark");
  await expect.poll(painted).toStrictEqual({
    isDark: true,
    controls: windowControlsColors(true),
  });
  await setTheme(app, "light");
  await expect.poll(painted).toStrictEqual({
    isDark: false,
    controls: windowControlsColors(false),
  });
});
