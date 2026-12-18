import type { ElectronApplication, Locator, Page } from "@playwright/test";
import { delay } from "es-toolkit";

import { contrastRatio } from "#core/tonal-tint.ts";

import { SHELL_URL, expect, findPage, test } from "./lib/app.ts";
import { paintedColour, paintedGrey } from "./lib/paint.ts";
import { hoverUntil } from "./lib/pointer.ts";
import { THEMES, onlyWithShots, shootWindow, shotPath } from "./lib/shots.ts";
import type { Theme } from "./lib/shots.ts";
import {
  DARK_PARTS,
  ELSEWHERE_URL,
  LOADER_MS,
  POPOUT_PATH,
  POPOUT_TITLE,
  RICH_MAIL,
  SIGN_IN_TITLE,
  STAR_BLUE,
  SUBJECT_HINT,
  armQuickSettings,
  maximiseCompose,
  openDarkThread,
  openLabelDialog,
  pickGmailTheme,
  pillNames,
} from "./lib/stand-in.ts";

/** Names of the white swatches the tests put in the page, as a person reads them. */
const SWATCH = {
  body: "White cell in a body",
  editor: "White cell in the editor",
  page: "White patch of Gmail's own page",
} as const;

const swatch = (name: string) =>
  `<div role="img" aria-label="${name}" style="background-color: #ffffff; width: 48px; height: 48px"></div>`;

const setSetting = (
  app: ElectronApplication,
  key: "extendDarkTheme" | "theme",
  value: boolean | Theme
) =>
  app.evaluate(
    async (_electron, [name, next]) => {
      const settings = Reflect.get(globalThis, "meruTestSettings") as {
        set: (key: string, value: unknown) => Promise<void>;
      };

      await settings.set(name, next);
    },
    [key, value] as const
  );

const setDarkTheme = (app: ElectronApplication, on: boolean) =>
  setSetting(app, "extendDarkTheme", on);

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

/** The stand-in's dark thread with its swatches, in Gmail's Dark theme. */
const openSwatchedThread = async (view: Page) => {
  await openDarkThread(view, true);
  await addSwatches(view);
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

// Opaque colours paint exactly, and so does an inversion, whose result is a
// whole channel value; a translucent colour blended over another lands near
// a rounding boundary that differs by platform.

/** Gmail's raised surface, `DARK.raised`. */
const RAISED = 51;

/** Gmail's surface, `DARK.surface`. */
const SURFACE = 44;

/** A sprite's `rgb(68, 68, 68)` inverted. */
const INVERTED = 187;

/**
 * A white at `alpha` over the raised pill, as a channel, within 2.5 of the
 * blend, which Chromium rounds differently on macOS, Linux and Windows.
 */
const overRaised = (alpha: number) =>
  expect.closeTo(RAISED + alpha * (WHITE - RAISED), -Math.log10(5));

const SECONDARY_TEXT = "rgba(255, 255, 255, 0.7)";

/** An icon in `DARK.secondary` on a raised pill, 193.8. */
const ENABLED_ICON = overRaised(0.7);

/** An icon in `DARK.disabled` on a raised pill, 128.5. */
const DISABLED_ICON = overRaised(0.38);

const CLEAR = "rgba(0, 0, 0, 0)";

const SURFACE_RGB = "rgb(44, 44, 44)";

const WHITE_RGB = "rgb(255, 255, 255)";

const color = (target: Locator) =>
  target.evaluate((element) => getComputedStyle(element).color);

const editorHtml = (view: Page) =>
  view
    .getByRole("textbox", { name: DARK_PARTS.editor })
    .evaluate((editor) => editor.innerHTML);

/** Whether a body and the editor read dark, and the grey Gmail's own page reads. */
const darkened = ([body = WHITE, editor = WHITE, own]: number[]) => [
  body < DARK_BELOW,
  editor < DARK_BELOW,
  own,
];

for (const theme of THEMES) {
  test(`paints a body and the editor dark under Gmail's Dark with the switch on, Meru's theme ${theme}, leaving Gmail's own page and the editor's HTML as they were, and restores both with the switch off`, async ({
    app,
    standIn,
  }) => {
    const view = await findPage(app, standIn.url);
    const swatches = [SWATCH.body, SWATCH.editor, SWATCH.page].map((name) =>
      view.getByRole("img", { name })
    );
    const readings = async (label: string) => {
      const greys: number[] = [];

      for (const target of swatches) {
        // oxlint-disable-next-line no-await-in-loop -- each is scrolled to in turn
        greys.push(await paintedGrey(app, view, target));
      }

      test.info().annotations.push({
        type: "greys",
        description: `${theme}, ${label}: ${greys.join(", ")}`,
      });

      return greys;
    };

    await setSetting(app, "theme", theme);
    await setDarkTheme(app, true);
    await openSwatchedThread(view);

    const before = await editorHtml(view);

    await expect(async () => {
      expect(darkened(await readings("on"))).toStrictEqual([true, true, WHITE]);
    }).toPass();
    expect(await debuggerAttached(app, standIn.url)).toBe(true);
    expect(
      await view.evaluate(
        () => matchMedia("(prefers-color-scheme: dark)").matches
      )
    ).toBe(true);

    // Meru's theme changing under the attached page changes nothing of it.
    await setSetting(app, "theme", theme === "light" ? "dark" : "light");
    await expect(async () => {
      expect(darkened(await readings("theme changed"))).toStrictEqual([
        true,
        true,
        WHITE,
      ]);
    }).toPass();
    await setSetting(app, "theme", theme);
    await expect(async () => {
      expect(darkened(await readings("theme back"))).toStrictEqual([
        true,
        true,
        WHITE,
      ]);
    }).toPass();
    expect(await editorHtml(view)).toBe(before);

    await setDarkTheme(app, false);
    expect(await readings("off")).toStrictEqual([WHITE, WHITE, WHITE]);
    expect(await debuggerAttached(app, standIn.url)).toBe(false);
    expect(
      await view.evaluate(
        () => matchMedia("(prefers-color-scheme: dark)").matches
      )
    ).toBe(theme === "dark");
    expect(await editorHtml(view)).toBe(before);

    await setDarkTheme(app, true);
    await expect(async () => {
      expect(darkened(await readings("on again"))).toStrictEqual([
        true,
        true,
        WHITE,
      ]);
    }).toPass();
  });
}

test("lets the debugger go on an error page at Gmail's address and attaches again once Gmail loads", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);

  await setDarkTheme(app, true);
  await openSwatchedThread(view);
  await expect.poll(() => debuggerAttached(app, standIn.url)).toBe(true);

  await standIn.refuse();
  await view.reload().catch(() => {
    // The error page is what is being looked at.
  });
  // Past the error page's load and anything settling after it.
  await delay(1500);

  expect(await debuggerAttached(app, standIn.url)).toBe(false);

  await standIn.answer();
  await view.reload();
  await openSwatchedThread(view);
  await expect.poll(() => debuggerAttached(app, standIn.url)).toBe(true);
  await expect
    .poll(() =>
      paintedGrey(app, view, view.getByRole("img", { name: SWATCH.body }))
    )
    .toBeLessThan(DARK_BELOW);
});

test("darkens the inline reply's frame around its darkened editor, as the docked compose is, and gives it back with the switch off", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);
  const frame = view.getByRole("group", { name: DARK_PARTS.replyHeader });

  await setDarkTheme(app, true);
  await openDarkThread(view, true);
  await view
    .getByRole("textbox", { name: DARK_PARTS.replyEditor })
    .evaluate((editor, html) => {
      editor.insertAdjacentHTML("afterbegin", html);
    }, swatch(SWATCH.editor));

  await expect
    .poll(() => paintedGrey(app, view, frame))
    .toBeLessThan(DARK_BELOW);
  await expect
    .poll(() =>
      paintedGrey(app, view, view.getByRole("img", { name: SWATCH.editor }))
    )
    .toBeLessThan(DARK_BELOW);

  await setDarkTheme(app, false);
  await expect.poll(() => paintedGrey(app, view, frame)).toBe(WHITE);
});

test("follows Gmail's theme picker, which applies a pick after the press, both ways, the layer and the debugger alike", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);
  const pane = view.getByRole("region", { name: DARK_PARTS.pane });
  const paneBackground = () =>
    pane.evaluate((element) => getComputedStyle(element).backgroundColor);

  await setDarkTheme(app, true);
  await openSwatchedThread(view);
  await expect.poll(() => debuggerAttached(app, standIn.url)).toBe(true);
  // Past the document's first check, and every check its move scheduled.
  await delay(2500);
  expect(await paneBackground()).toBe(CLEAR);

  await pickGmailTheme(view, false);
  await expect
    .poll(() => debuggerAttached(app, standIn.url), { timeout: 1500 })
    .toBe(false);
  expect(await paneBackground()).toBe(WHITE_RGB);

  await pickGmailTheme(view, true);
  await expect
    .poll(() => debuggerAttached(app, standIn.url), { timeout: 1500 })
    .toBe(true);
  expect(await paneBackground()).toBe(CLEAR);
});

/**
 * How long after the stand-in's pick, `since` its `themePickedAt` or its
 * `themeAppliedAt`, `target`'s background first reads other than `was`,
 * sampled at each frame; started before the pick.
 */
const turnsAfter = (
  target: Locator,
  was: string,
  since: "themePickedAt" | "themeAppliedAt"
) =>
  target.evaluate(
    (element, [before, mark]) =>
      // oxlint-disable-next-line promise/avoid-new -- a frame is only had by waiting for one
      new Promise<number>((resolve) => {
        const sample = () => {
          const at = Reflect.get(window, mark) as number | undefined;

          if (
            at !== undefined &&
            getComputedStyle(element).backgroundColor !== before
          ) {
            resolve(performance.now() - at);

            return;
          }

          requestAnimationFrame(sample);
        };

        sample();
      }),
    [was, since] as const
  );

test("follows a pick in quick settings by the keyboard within 600 ms, and leaves its panel dark over the light page under 150 ms after a pick by pointer applies", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);
  const pane = view.getByRole("region", { name: DARK_PARTS.pane });
  const menu = view.getByRole("menu", { name: DARK_PARTS.quickSettings });
  const tile = view.getByRole("menuitemradio", { name: DARK_PARTS.themeTile });

  await setDarkTheme(app, true);
  await openSwatchedThread(view);
  await expect.poll(() => debuggerAttached(app, standIn.url)).toBe(true);
  // Past the document's first check, and every check its move scheduled.
  await delay(2500);

  await armQuickSettings(view, false);
  await expect
    .poll(() =>
      menu.evaluate((element) => getComputedStyle(element).backgroundColor)
    )
    .toBe(SURFACE_RGB);

  const keyboard = turnsAfter(pane, CLEAR, "themePickedAt");

  await tile.focus();
  await view.keyboard.press("Enter");

  const keyboardMs = await keyboard;

  test.info().annotations.push({
    type: "keyboard pick, layer off after",
    description: `${Math.round(keyboardMs)} ms`,
  });
  expect(keyboardMs).toBeLessThan(600);
  await expect
    .poll(() => debuggerAttached(app, standIn.url), { timeout: 1500 })
    .toBe(false);

  await armQuickSettings(view, true);
  await tile.click();
  await expect
    .poll(() => debuggerAttached(app, standIn.url), { timeout: 1500 })
    .toBe(true);
  // Past the last read of that pick.
  await delay(1600);

  await armQuickSettings(view, false);

  const pointer = turnsAfter(menu, SURFACE_RGB, "themeAppliedAt");

  await tile.click();

  const pointerMs = await pointer;

  test.info().annotations.push({
    type: "pointer pick, panel dark after it applied",
    description: `${Math.round(pointerMs)} ms`,
  });
  expect(pointerMs).toBeLessThan(150);
});

test("darkens the light pills of a reply and the docked compose, inverts their icons and the reply header's, and keeps the stuck Send bar's backdrop opaque", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);
  const grey = (target: Locator) => paintedGrey(app, view, target);
  const reply = pillNames("reply");
  const docked = pillNames("docked");

  await setDarkTheme(app, true);
  await openDarkThread(view, true);
  await expect
    .poll(() => grey(view.getByRole("toolbar", { name: reply.toolbar })))
    .toBe(RAISED);

  const readings = {
    pills: [
      await grey(view.getByRole("toolbar", { name: docked.toolbar })),
      await grey(view.getByRole("group", { name: reply.undo })),
      await grey(view.getByRole("group", { name: docked.undo })),
      await grey(view.getByRole("button", { name: DARK_PARTS.trimmed })),
    ],
    icons: [
      await grey(view.getByRole("img", { name: reply.bold })),
      await grey(view.getByRole("img", { name: docked.bold })),
      await grey(view.getByRole("img", { name: DARK_PARTS.replyType })),
      await grey(view.getByRole("img", { name: DARK_PARTS.replyPopOut })),
    ],
    backdrop: await grey(view.getByRole("img", { name: DARK_PARTS.backdrop })),
    recipients: await view
      .getByText(DARK_PARTS.recipients)
      .evaluate((element) => getComputedStyle(element).color),
  };

  expect(readings).toStrictEqual({
    pills: [RAISED, RAISED, RAISED, RAISED],
    icons: [INVERTED, INVERTED, INVERTED, INVERTED],
    backdrop: SURFACE,
    recipients: SECONDARY_TEXT,
  });
});

test("lightens what the pills, the reply's header, the From row and a message's header still draw dark, and dims a disabled button's icon", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);
  const grey = (target: Locator, across?: number) =>
    paintedGrey(app, view, target, across);
  const reply = pillNames("reply");
  const docked = pillNames("docked");

  await setDarkTheme(app, true);
  await openDarkThread(view, true);
  await expect
    .poll(() => grey(view.getByRole("toolbar", { name: reply.toolbar })))
    .toBe(RAISED);

  const readings = {
    fonts: [
      await color(view.getByRole("option", { name: reply.font })),
      await color(view.getByRole("option", { name: docked.font })),
    ],
    undo: [
      await grey(view.getByRole("button", { name: reply.undoButton })),
      await grey(view.getByRole("button", { name: docked.undoButton })),
    ],
    redo: [
      await grey(view.getByRole("button", { name: reply.redoButton })),
      await grey(view.getByRole("button", { name: docked.redoButton })),
    ],
    sprites: [
      // The type button's arrow, its pseudo-element after the 16 px icon.
      await grey(
        view.getByRole("button", { name: DARK_PARTS.replyTypeMenu }),
        0.75
      ),
      await grey(view.getByRole("img", { name: DARK_PARTS.fromArrow })),
      await grey(view.getByRole("button", { name: DARK_PARTS.showDetails })),
    ],
  };

  expect(readings).toStrictEqual({
    fonts: [SECONDARY_TEXT, SECONDARY_TEXT],
    undo: [ENABLED_ICON, ENABLED_ICON],
    redo: [DISABLED_ICON, DISABLED_ICON],
    sprites: [INVERTED, INVERTED, INVERTED],
  });
});

test("attaches nothing while Gmail is light, the switch on", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);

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
  const view = await findPage(app, standIn.url);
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

/** A grey neither Gmail's loader, white or dark, nor its Dark page paints. */
const MARKER = 100;

/** A computed `rgb()` or `rgba()` colour as it shows over an opaque one, as `#rrggbb`. */
const shownOver = (colour: string, background: string) => {
  const [red = 0, green = 0, blue = 0, alpha = 1] =
    colour.match(/[\d.]+/gu)?.map(Number) ?? [];
  const under = background.match(/[\d.]+/gu)?.map(Number) ?? [];

  return `#${[red, green, blue]
    .map((channel, index) =>
      Math.round(channel * alpha + (under[index] ?? 0) * (1 - alpha))
        .toString(16)
        .padStart(2, "0")
    )
    .join("")}`;
};

test("paints Gmail's loader as Gmail Dark's page from the first capture of a reload", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);

  await setDarkTheme(app, true);
  await openSwatchedThread(view);
  await expect.poll(() => debuggerAttached(app, standIn.url)).toBe(true);
  // Marks the corner of the page being left, which Chromium may keep on
  // screen until the reloaded page first paints.
  await view.evaluate((grey) => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div style="position: fixed; top: 0; left: 0; width: 16px; height: 16px; z-index: 2000; background-color: rgb(${grey}, ${grey}, ${grey})"></div>`
    );
  }, MARKER);
  standIn.setLoader(true);

  // The corner, captured as often as main can from the reload while the
  // loader shows, by milliseconds since the new document committed.
  const { captures, loader } = await app.evaluate(
    async ({ webContents }, { url, loaderMs }) => {
      const contents = webContents
        .getAllWebContents()
        .find((candidate) => candidate.getURL().startsWith(url));

      if (!contents) {
        throw new Error("No web contents shows the page");
      }

      let committed: number | undefined;
      let hint:
        | Promise<Record<"background" | "text" | "link", string>>
        | undefined;
      const seen: { ms: number; grey: number }[] = [];

      contents.once("did-navigate", () => {
        committed = Date.now();
        // The loader's hint and link as the reload's first frame draws them.
        contents.once("dom-ready", () => {
          hint =
            contents.executeJavaScript(`new Promise((resolve) => requestAnimationFrame(() => {
            const hint = document.getElementById("stb-msg");
            resolve({
              background: getComputedStyle(document.getElementById("loading")).backgroundColor,
              text: getComputedStyle(hint).color,
              link: getComputedStyle(hint.getElementsByTagName("a")[0]).color,
            });
          }))`);
        });
      });
      contents.reload();

      const started = Date.now();

      // The loader goes `loaderMs` after the new document runs its script,
      // later than this, and the reloaded page behind it is light.
      while (Date.now() - started < loaderMs) {
        try {
          // oxlint-disable-next-line no-await-in-loop -- one capture after the other
          const image = await contents.capturePage({
            x: 4,
            y: 4,
            width: 1,
            height: 1,
          });
          const [grey] = image.toBitmap();

          if (committed !== undefined && grey !== undefined) {
            seen.push({ ms: Date.now() - committed, grey });
          }
        } catch {
          // Nothing to capture between documents.
        }
      }

      return { captures: seen, loader: await hint };
    },
    { url: standIn.url, loaderMs: LOADER_MS }
  );
  const firstOfNew = captures.find(({ grey }) => grey !== MARKER);

  test.info().annotations.push({
    type: "captures after commit",
    description: captures.map(({ ms, grey }) => `${ms}:${grey}`).join(" "),
  });
  expect(firstOfNew?.grey).toBe(17);
  expect(captures.filter(({ grey }) => grey === 255)).toStrictEqual([]);
  expect(loader?.background).toBe("rgb(17, 17, 17)");

  const background = loader?.background ?? "";

  expect(
    contrastRatio(shownOver(loader?.text ?? "", background), "#111111")
  ).toBeGreaterThanOrEqual(4.5);
  expect(
    contrastRatio(shownOver(loader?.link ?? "", background), "#111111")
  ).toBeGreaterThanOrEqual(4.5);
});

/** Gmail Dark's surface under a message's header, where live the stars sit. */
const SURFACE_HEX = "#2c2c2c";

test("lightens a starred star in whatever colour was picked to at least 3:1 on Gmail Dark's surface, keeping the yellow yellow, and gives Gmail's back with the switch off", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);
  const star = (name: string) =>
    paintedColour(app, view, view.getByRole("checkbox", { name, exact: true }));
  const blue = () => star(DARK_PARTS.starred);

  await setDarkTheme(app, true);
  await openDarkThread(view, true);
  await expect
    .poll(async () => contrastRatio(await blue(), SURFACE_HEX))
    .toBeGreaterThanOrEqual(3);

  const on = {
    blue: await blue(),
    yellow: await star(DARK_PARTS.starredYellow),
  };

  test.info().annotations.push({
    type: "starred stars on",
    description: `${on.blue} ${contrastRatio(on.blue, SURFACE_HEX).toFixed(2)}:1, ${on.yellow} ${contrastRatio(on.yellow, SURFACE_HEX).toFixed(2)}:1`,
  });
  expect(contrastRatio(on.yellow, SURFACE_HEX)).toBeGreaterThanOrEqual(3);
  const [red = 0, green = 0, blueChannel = 255] =
    on.yellow.match(/[\da-f]{2}/gu)?.map((pair) => Number.parseInt(pair, 16)) ??
    [];

  // Still yellow, red and green high and blue low, as no inversion leaves it.
  expect(red).toBeGreaterThan(0xf0);
  expect(green).toBeGreaterThan(0xc0);
  expect(blueChannel).toBeLessThan(0x40);

  await setDarkTheme(app, false);
  await expect.poll(blue).toBe(shownOver(STAR_BLUE, "rgb(0, 0, 0)"));
  expect(contrastRatio(await blue(), SURFACE_HEX)).toBeLessThan(2.5);
});

test("gives the Subject field's hint in compose at least 4.5:1 on the dark window, where Gmail's own reads 3.08:1, and Gmail's back with the switch off", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);
  const subject = view.getByRole("textbox", { name: DARK_PARTS.subjectField });
  const hint = () =>
    subject.evaluate((input) => getComputedStyle(input, "::placeholder").color);

  await setDarkTheme(app, true);
  await openDarkThread(view, true);
  await expect.poll(hint).toBe(SECONDARY_TEXT);

  const window = await subject.evaluate(
    (input) => getComputedStyle(input.closest(".aaZ") ?? input).backgroundColor
  );

  expect(window).toBe(SURFACE_RGB);
  expect(
    contrastRatio(shownOver(await hint(), window), SURFACE_HEX)
  ).toBeGreaterThanOrEqual(4.5);
  expect(
    contrastRatio(shownOver(SUBJECT_HINT, window), SURFACE_HEX)
  ).toBeLessThan(3.1);

  await setDarkTheme(app, false);
  await expect.poll(hint).toBe(SUBJECT_HINT);
});

test("darkens an attachment tile's folded corner to the tile's own grey, leaving a copy in mail as written, and gives Gmail's white back with the switch off", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);
  const corner = view.getByRole("img", {
    name: `${DARK_PARTS.corner}, ${DARK_PARTS.attachment}`,
  });
  // The sprite's white, above its fold.
  const white = () =>
    paintedColour(app, view, corner, { across: 0.85, down: 0.15 });
  const raisedHex = `#${RAISED.toString(16).repeat(3)}`;

  await setDarkTheme(app, true);
  await openDarkThread(view, true);
  await expect.poll(white).toBe(raisedHex);

  const copies = await view
    .getByRole("img", {
      name: `${DARK_PARTS.corner}, ${DARK_PARTS.mimicAttachment}`,
    })
    .all();

  expect(copies).toHaveLength(2);
  for (const copy of copies) {
    expect(
      // oxlint-disable-next-line no-await-in-loop -- one copy after the other
      await copy.evaluate(
        (element) => getComputedStyle(element, "::after").filter
      )
    ).toBe("none");
  }

  await setDarkTheme(app, false);
  await expect.poll(white).toBe("#ffffff");
});

test("paints a pop-out's body dark while the tab's Gmail is Dark, leaving the window's own page as Gmail draws it", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);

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

  const popout = await findPage(
    app,
    `${standIn.url}${POPOUT_PATH.slice(1)}?ver=1&search=inbox`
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
    const view = await findPage(app, standIn.url);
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
    // The rest of the body, its grey rows, and the editor below it.
    await view.getByText("Light", { exact: true }).scrollIntoViewIfNeeded();
    await shootWindow(app, shell, shotPath("dark-emails-grey-rows", "dark"));
    await view
      .getByRole("textbox", { name: DARK_PARTS.editor })
      .scrollIntoViewIfNeeded();
    await shootWindow(app, shell, shotPath("dark-emails-editor", "dark"));
    await view
      .getByRole("textbox", { name: DARK_PARTS.replyEditor })
      .scrollIntoViewIfNeeded();
    await shootWindow(app, shell, shotPath("dark-emails-reply", "dark"));
  });

  for (const theme of THEMES) {
    test(`the dark theme's leftovers under Gmail's Dark, Meru's theme ${theme}`, async ({
      app,
      standIn,
    }) => {
      const view = await findPage(app, standIn.url);
      const shell = await findPage(app, SHELL_URL);
      const shoot = (surface: string) =>
        shootWindow(app, shell, shotPath(`dark-leftovers-${surface}`, theme));

      await setSetting(app, "theme", theme);
      // The shell alone: Gmail's page keeps the scheme main gives it.
      await shell.emulateMedia({ colorScheme: theme });
      await setDarkTheme(app, true);
      await openDarkThread(view, true);
      await expect.poll(() => debuggerAttached(app, standIn.url)).toBe(true);
      await delay(2500);

      await view
        .getByRole("checkbox", { name: DARK_PARTS.star, exact: true })
        .scrollIntoViewIfNeeded();
      await shoot("stars");
      await view.getByText(DARK_PARTS.attachment).scrollIntoViewIfNeeded();
      await shoot("attachment");

      await view.evaluate(() => {
        scrollTo(0, 0);
      });
      await hoverUntil(
        view,
        view.getByRole("link", { name: "Another site" }),
        view.getByText(ELSEWHERE_URL, { exact: true })
      );
      await delay(300);
      await shoot("hovered-link");
      await view.mouse.move(1, 1);

      await maximiseCompose(view, true);
      await view
        .getByRole("dialog", { name: DARK_PARTS.compose })
        .scrollIntoViewIfNeeded();
      await shoot("maximised-compose");
      await maximiseCompose(view, false);

      await openLabelDialog(view);

      const dialog = view.getByRole("alertdialog", {
        name: DARK_PARTS.labelDialog,
      });

      await dialog.scrollIntoViewIfNeeded();
      await shoot("label-dialog");
      await dialog.getByRole("textbox").fill("Work");
      await shoot("label-dialog-named");

      // Quick settings' panel 110 ms after a pick of Default applies, while
      // a read only at 500 ms would still draw it dark over the light page.
      await armQuickSettings(view, false);
      await view
        .getByRole("menuitemradio", { name: DARK_PARTS.themeTile })
        .click();
      await view.evaluate(
        () =>
          // oxlint-disable-next-line promise/avoid-new -- a frame is only had by waiting for one
          new Promise((resolve) => {
            const check = () => {
              if (Reflect.get(window, "themeAppliedAt") === undefined) {
                requestAnimationFrame(check);
              } else {
                setTimeout(resolve, 110);
              }
            };

            check();
          })
      );
      await shoot("quick-settings");
    });
  }
});
