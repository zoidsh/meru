import type { ElectronApplication, Page } from "@playwright/test";

import {
  SHELL_URL,
  clickMenuItem,
  expect,
  findOverlayDocument,
  findPage,
  openContextMenu,
  test,
  writeState,
} from "./lib/app.ts";
import { POPOUT_PATH } from "./lib/stand-in.ts";

const isMacOS = process.platform === "darwin";

const menuCount = (app: ElectronApplication) =>
  app.evaluate(
    () => (Reflect.get(globalThis, "meruTestContextMenus") as unknown[]).length
  );

const mainWindowId = (app: ElectronApplication) =>
  app.evaluate(
    ({ BrowserWindow }, url) =>
      BrowserWindow.getAllWindows().find((window) =>
        window.webContents.getURL().startsWith(url)
      )?.id,
    SHELL_URL
  );

/** Which web contents a test sends input to. */
type Target =
  | { url: string }
  /** The overlay's blank document, the one in the main window. */
  | { overlay: true };

type Modifier = "alt" | "shift";

type Input =
  | { type: "keyDown" | "keyUp"; keyCode: string; modifiers?: Modifier[] }
  | { type: "mouseDown" | "mouseUp"; x: number; y: number };

/**
 * Input as the system hands it to a web contents, which its
 * `before-input-event` hears, unlike Playwright's keyboard.
 */
const send = (
  app: ElectronApplication,
  target: Target,
  inputs: readonly Input[]
) =>
  app.evaluate(
    ({ BaseWindow, webContents }, request) => {
      const main = BaseWindow.getAllWindows().find(
        (window) =>
          "webContents" in window &&
          (window.webContents as Electron.WebContents)
            .getURL()
            .startsWith(request.shellUrl)
      );
      const contents = webContents
        .getAllWebContents()
        .find((candidate) =>
          "url" in request.target
            ? candidate.getURL().startsWith(request.target.url)
            : candidate.getURL() === "about:blank" &&
              main?.contentView.children.some(
                (view) =>
                  "webContents" in view && view.webContents === candidate
              )
        );

      if (!contents) {
        throw new Error("No such web contents");
      }

      for (const input of request.inputs) {
        contents.sendInputEvent(
          "x" in input ? { button: "left", clickCount: 1, ...input } : input
        );
      }
    },
    { target, inputs, shellUrl: SHELL_URL }
  ) as Promise<void>;

const press = (keyCode: string, modifiers: Modifier[] = []): Input[] => [
  { type: "keyDown", keyCode, modifiers },
  { type: "keyUp", keyCode, modifiers },
];

const F10 = press("F10");
const ALT = press("Alt");

/** The keys a page's document hears from here on, as `keydown`s. */
const followKeys = async (page: Page) => {
  await page.evaluate(() => {
    const heard: string[] = [];

    Reflect.set(window, "heardKeys", heard);
    window.addEventListener(
      "keydown",
      (event) => {
        heard.push(event.key);
      },
      true
    );
  });

  return () =>
    page.evaluate(() => Reflect.get(window, "heardKeys") as string[]);
};

test("off macOS the title bar's last button, Menu, pops up the application menu under itself, each of its menus with an access key of its own, as F10 and a bare tap of Alt do from the main window's page, overlay and shell, swallowing the key, while Alt with another key or a click opens none, and a pop-up keeps both keys for its page; macOS draws no button and leaves F10 to the page", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const gmail = await findPage(app, standIn.url);
  const button = shell
    .getByRole("banner", { name: "Title bar" })
    .getByRole("button", { name: "Menu" });

  const gmailKeys = await followKeys(gmail);

  if (isMacOS) {
    await expect(
      shell.getByRole("button", { name: "Do Not Disturb" })
    ).toBeVisible();
    await expect(button).toHaveCount(0);

    const before = await menuCount(app);

    await send(app, { url: standIn.url }, F10);
    await expect.poll(gmailKeys).toStrictEqual(["F10"]);
    expect(await menuCount(app)).toBe(before);

    return;
  }

  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("tabindex", "-1");
  // Last in the right-hand group.
  expect(
    await button.evaluate((element) => element.nextElementSibling === null)
  ).toBeTruthy();

  const windowId = await mainWindowId(app);
  const box = await button.boundingBox();
  const corner = box && {
    x: Math.round(box.x),
    y: Math.round(box.y + box.height),
  };
  const expectUnderButton = (
    menu: Awaited<ReturnType<typeof openContextMenu>>
  ) => {
    expect(menu.windowId).toBe(windowId);
    expect(menu.at).toStrictEqual(corner);
    expect(menu.items).toStrictEqual(
      expect.arrayContaining(["Edit", "View", "Mail", "Tabs", "Window"])
    );
  };

  const clicked = await openContextMenu(app, () => button.click());

  expectUnderButton(clicked);
  // Alt then a menu's letter walks to it, so no two menus share one.
  expect(clicked.accessKeys).not.toContain(null);
  expect(new Set(clicked.accessKeys).size).toBe(clicked.accessKeys.length);

  const gmailPage = { url: standIn.url };

  expectUnderButton(
    await openContextMenu(app, () => send(app, gmailPage, F10))
  );
  expectUnderButton(
    await openContextMenu(app, () => send(app, gmailPage, ALT))
  );
  // The page never heard F10, nor Alt's release, which opened it; Alt's
  // press reaches it, since only its release says it was a tap.
  expect(await gmailKeys()).toStrictEqual(["Alt"]);

  const overlay = await findOverlayDocument(app);

  // New tab runs only while the main window has the focus, which nothing
  // above gives it for sure on Windows, so main gives the shell's page it.
  await app.evaluate(({ webContents }, shellUrl) => {
    webContents
      .getAllWebContents()
      .find((contents) => contents.getURL().startsWith(shellUrl))
      ?.focus();
  }, SHELL_URL);
  await clickMenuItem(app, "app.open");
  await expect(overlay.getByRole("dialog", { name: "New tab" })).toBeVisible();
  expectUnderButton(
    await openContextMenu(app, () => send(app, { overlay: true }, F10))
  );
  await overlay.keyboard.press("Escape");
  await expect(overlay.getByRole("dialog")).toHaveCount(0);

  expectUnderButton(
    await openContextMenu(app, () => send(app, { url: SHELL_URL }, ALT))
  );

  // None of these opens one, so the F10 after them is the only one counted.
  const before = await menuCount(app);

  await send(app, gmailPage, [
    { type: "keyDown", keyCode: "Alt", modifiers: ["alt"] },
    { type: "keyDown", keyCode: "Shift", modifiers: ["alt", "shift"] },
    { type: "keyDown", keyCode: "J", modifiers: ["alt", "shift"] },
    { type: "keyUp", keyCode: "J", modifiers: ["alt", "shift"] },
    { type: "keyUp", keyCode: "Shift", modifiers: ["alt"] },
    { type: "keyUp", keyCode: "Alt" },
    { type: "keyDown", keyCode: "Alt", modifiers: ["alt"] },
    { type: "mouseDown", x: 10, y: 10 },
    { type: "mouseUp", x: 10, y: 10 },
    { type: "keyUp", keyCode: "Alt" },
  ]);
  await send(app, gmailPage, F10);
  await expect.poll(() => menuCount(app)).toBe(before + 1);
  expect(await menuCount(app)).toBe(before + 1);

  // A pop-up has no Menu button, so its page keeps both keys.
  const popoutUrl = `${standIn.url}${POPOUT_PATH.slice(1)}`;

  await gmail.getByRole("button", { name: "Pop out compose" }).click();

  const popoutKeys = await followKeys(await findPage(app, popoutUrl));

  await send(app, { url: popoutUrl }, [...F10, ...ALT]);
  await expect.poll(popoutKeys).toStrictEqual(["F10", "Alt"]);
  expect(await menuCount(app)).toBe(before + 1);
});
