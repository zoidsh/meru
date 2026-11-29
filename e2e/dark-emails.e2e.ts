import type { ElectronApplication, Locator, Page } from "@playwright/test";
import { delay } from "es-toolkit";

import { SHELL_URL, expect, findPage, test } from "./lib/app.ts";
import { onlyWithShots, shootWindow, shotPath } from "./lib/shots.ts";
import {
  DARK_PARTS,
  POPOUT_PATH,
  POPOUT_TITLE,
  RICH_MAIL,
  SIGN_IN_TITLE,
  openDarkThread,
} from "./lib/stand-in.ts";

/** Names of the white swatches the tests put in the page, as a person reads them. */
const SWATCH = {
  body: "White cell in a body",
  editor: "White cell in the editor",
  page: "White patch of Gmail's own page",
} as const;

const swatch = (name: string) =>
  `<div role="img" aria-label="${name}" style="background-color: #ffffff; width: 48px; height: 48px"></div>`;

const setDarkTheme = (app: ElectronApplication, on: boolean) =>
  app.evaluate(async (_electron, value) => {
    const settings = Reflect.get(globalThis, "meruTestSettings") as {
      set: (key: string, value: unknown) => Promise<void>;
    };

    await settings.set("extendDarkTheme", value);
  }, on);

/** Puts a white swatch in the first body, in the docked editor and in Gmail's own page outside both. */
const addSwatches = (view: Page) =>
  view.evaluate(
    ([body, editor, own]) => {
      document.querySelector(".a3s")?.insertAdjacentHTML("afterbegin", body);
      document
        .querySelector('[g_editable="true"]')
        ?.insertAdjacentHTML("afterbegin", editor);
      document
        .querySelector('[role="main"]')
        ?.insertAdjacentHTML("afterbegin", own);
    },
    [swatch(SWATCH.body), swatch(SWATCH.editor), swatch(SWATCH.page)] as const
  );

/**
 * The page as the app shows it, with Playwright's emulation of the light
 * scheme taken off: under it, Chromium's auto dark ignores `color-scheme:
 * only light`, so Gmail's own page would darken as it never does in the app.
 */
const unemulated = async (page: Page) => {
  await page.emulateMedia({ colorScheme: null });

  return page;
};

/** The stand-in's dark thread with its swatches, in Gmail's Dark theme. */
const openSwatchedThread = async (view: Page) => {
  await openDarkThread(view, true);
  await addSwatches(view);
};

/**
 * The grey a swatch paints at its centre, as the page's web contents
 * captures it: Chromium's auto dark is in paint alone, so no computed style
 * shows it. Each swatch is a neutral grey, so the bitmap's channel order
 * does not matter.
 */
const paintedGrey = async (
  app: ElectronApplication,
  page: Page,
  target: Locator
) => {
  await target.scrollIntoViewIfNeeded();

  const box = await target.boundingBox();

  if (!box) {
    throw new Error("The swatch is not drawn");
  }

  return app.evaluate(
    async ({ webContents }, { url, x, y }) => {
      const contents = webContents
        .getAllWebContents()
        .find((candidate) => candidate.getURL() === url);

      if (!contents) {
        throw new Error("No web contents shows the page");
      }

      const image = await contents.capturePage({ x, y, width: 1, height: 1 });

      return image.toBitmap()[0];
    },
    {
      url: page.url(),
      x: Math.round(box.x + box.width / 2),
      y: Math.round(box.y + box.height / 2),
    }
  );
};

/** Whether main's own debugger is attached to the page's web contents. */
const debuggerAttached = (app: ElectronApplication, url: string) =>
  app.evaluate(
    ({ webContents }, pageUrl) =>
      webContents
        .getAllWebContents()
        .find((candidate) => candidate.getURL().startsWith(pageUrl))
        ?.debugger.isAttached() ?? false,
    url
  );

/** Under Chromium's auto dark a white background paints about `rgb(18)`. */
const DARK_BELOW = 64;

const WHITE = 255;

const editorHtml = (view: Page) =>
  view
    .getByRole("textbox", { name: DARK_PARTS.editor })
    .evaluate((editor) => editor.innerHTML);

test("paints a body and the editor dark under Gmail's Dark with the switch on, leaving Gmail's own page and the editor's HTML as they were, and restores both with the switch off", async ({
  app,
  standIn,
}) => {
  const view = await unemulated(await findPage(app, standIn.url));
  const body = view.getByRole("img", { name: SWATCH.body });
  const editor = view.getByRole("img", { name: SWATCH.editor });
  const own = view.getByRole("img", { name: SWATCH.page });

  await setDarkTheme(app, true);
  await openSwatchedThread(view);

  const before = await editorHtml(view);

  await expect
    .poll(() => paintedGrey(app, view, body))
    .toBeLessThan(DARK_BELOW);
  await expect
    .poll(() => paintedGrey(app, view, editor))
    .toBeLessThan(DARK_BELOW);
  await expect.poll(() => paintedGrey(app, view, own)).toBe(WHITE);
  expect(await editorHtml(view)).toBe(before);
  expect(await debuggerAttached(app, standIn.url)).toBe(true);

  await setDarkTheme(app, false);
  await expect.poll(() => paintedGrey(app, view, body)).toBe(WHITE);
  await expect.poll(() => paintedGrey(app, view, editor)).toBe(WHITE);
  await expect.poll(() => paintedGrey(app, view, own)).toBe(WHITE);
  expect(await debuggerAttached(app, standIn.url)).toBe(false);
  expect(await editorHtml(view)).toBe(before);

  await setDarkTheme(app, true);
  await expect
    .poll(() => paintedGrey(app, view, body))
    .toBeLessThan(DARK_BELOW);
  await expect.poll(() => paintedGrey(app, view, own)).toBe(WHITE);
});

test("attaches nothing while Gmail is light, the switch on", async ({
  app,
  standIn,
}) => {
  const view = await unemulated(await findPage(app, standIn.url));

  await setDarkTheme(app, true);
  await openDarkThread(view, false);
  await addSwatches(view);
  // Past the settled check that says Gmail is light.
  await delay(2500);

  expect(await debuggerAttached(app, standIn.url)).toBe(false);
  expect(
    await paintedGrey(app, view, view.getByRole("img", { name: SWATCH.body }))
  ).toBe(WHITE);
});

test("keeps a body dark across a reload without letting the debugger go, and lets it go before sign-in, attaching again back on Gmail", async ({
  app,
  standIn,
}) => {
  const view = await unemulated(await findPage(app, standIn.url));
  const body = view.getByRole("img", { name: SWATCH.body });

  await setDarkTheme(app, true);
  await openSwatchedThread(view);
  await expect
    .poll(() => paintedGrey(app, view, body))
    .toBeLessThan(DARK_BELOW);

  // Main's own state, read every few milliseconds through the reload and
  // past the reloaded page's settled check.
  await app.evaluate(({ webContents }, url) => {
    const contents = webContents
      .getAllWebContents()
      .find((candidate) => candidate.getURL().startsWith(url));
    const seen: boolean[] = [];
    const timer = setInterval(() => {
      seen.push(contents?.debugger.isAttached() ?? false);
    }, 5);

    Reflect.set(globalThis, "meruDarkEmailsSampled", () => {
      clearInterval(timer);

      return seen;
    });
  }, standIn.url);
  await view.reload();
  await openSwatchedThread(view);
  await delay(2500);

  const sampled = await app.evaluate(() =>
    (Reflect.get(globalThis, "meruDarkEmailsSampled") as () => boolean[])()
  );

  expect(sampled.length).toBeGreaterThan(100);
  expect(sampled.filter((attached) => !attached)).toStrictEqual([]);
  expect(await paintedGrey(app, view, body)).toBeLessThan(DARK_BELOW);

  await view.evaluate((url) => {
    location.href = url;
  }, standIn.signInUrl);
  await expect(
    view.getByRole("heading", { name: SIGN_IN_TITLE })
  ).toBeVisible();
  expect(await debuggerAttached(app, standIn.signInUrl)).toBe(false);

  await view.evaluate((url) => {
    location.href = url;
  }, standIn.url);
  await expect.poll(() => debuggerAttached(app, standIn.url)).toBe(true);
  await openSwatchedThread(view);
  await expect
    .poll(() => paintedGrey(app, view, body))
    .toBeLessThan(DARK_BELOW);
});

test("paints a pop-out's body dark while the tab's Gmail is Dark, leaving the window's own page as Gmail draws it", async ({
  app,
  standIn,
}) => {
  const view = await unemulated(await findPage(app, standIn.url));

  await setDarkTheme(app, true);
  await openSwatchedThread(view);
  await expect
    .poll(() =>
      paintedGrey(app, view, view.getByRole("img", { name: SWATCH.body }))
    )
    .toBeLessThan(DARK_BELOW);
  await view
    .getByRole("button", { name: "Open conversation in new window" })
    .click();

  const popout = await unemulated(
    await findPage(
      app,
      `${standIn.url}${POPOUT_PATH.slice(1)}?ver=1&search=inbox`
    )
  );

  await expect(
    popout.getByRole("heading", { name: POPOUT_TITLE })
  ).toBeVisible();
  await popout.evaluate(
    ([body, own]) => {
      document.body.insertAdjacentHTML(
        "beforeend",
        `<div data-message-id="#msg-a:r1"><div class="ii gt"><div class="a3s">${body}</div></div></div>${own}`
      );
    },
    [swatch(SWATCH.body), swatch(SWATCH.page)] as const
  );

  await expect
    .poll(() =>
      paintedGrey(app, popout, popout.getByRole("img", { name: SWATCH.body }))
    )
    .toBeLessThan(DARK_BELOW);
  expect(
    await paintedGrey(
      app,
      popout,
      popout.getByRole("img", { name: SWATCH.page })
    )
  ).toBe(WHITE);
});

test.describe("pictures", () => {
  test.beforeEach(onlyWithShots);

  test("a thread with a rich body, light and dark", async ({
    app,
    standIn,
  }) => {
    const view = await unemulated(await findPage(app, standIn.url));
    const shell = await findPage(app, SHELL_URL);
    const richBody = view.getByText(RICH_MAIL.heading);
    const show = async (dark: boolean) => {
      await view.reload();
      await openDarkThread(view, dark, RICH_MAIL.html);
      await expect(richBody).toBeVisible();
      await delay(2500);
    };

    await setDarkTheme(app, true);
    await show(false);
    await shootWindow(app, shell, shotPath("dark-emails", "light"));
    await show(true);
    await shootWindow(app, shell, shotPath("dark-emails", "dark"));
  });
});
