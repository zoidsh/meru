import type { ElectronApplication, Locator, Page } from "@playwright/test";

import type { GmailHealth } from "#contract/gmail.ts";
import { DARK } from "#core/gmail-dark.ts";

import { expect, findPage, test } from "./lib/app.ts";
import {
  DARK_PARTS,
  REPLY_BAR_SHADOW,
  SUBJECT_HINT,
  maximiseCompose,
  openLabelDialog,
  openDarkThread,
  setGmailDark,
} from "./lib/stand-in.ts";

const WHITE = "rgb(255, 255, 255)";

const CLEAR = "rgba(0, 0, 0, 0)";

const lastHooks = (app: ElectronApplication) =>
  app.evaluate(
    () =>
      (
        Reflect.get(globalThis, "meruTestGmailPage") as {
          health: GmailHealth[];
        }
      ).health.at(-1)?.hooks
  );

const setDarkTheme = (app: ElectronApplication, on: boolean) =>
  app.evaluate(async (_electron, value) => {
    const settings = Reflect.get(globalThis, "meruTestSettings") as {
      set: (key: string, value: unknown) => Promise<void>;
    };

    await settings.set("extendDarkTheme", value);
  }, on);

const style = (locator: Locator, property: string) =>
  locator.evaluate(
    (element, name) => getComputedStyle(element).getPropertyValue(name),
    property
  );

/** The style of what holds `locator`'s element, `levels` up. */
const holderStyle = (locator: Locator, property: string, levels: number) =>
  locator.evaluate(
    (element, [name, up]) => {
      let holder: Element | null = element;

      for (let level = 0; level < up; level += 1) {
        holder = holder?.parentElement ?? null;
      }

      return holder ? getComputedStyle(holder).getPropertyValue(name) : "";
    },
    [property, levels] as const
  );

const parts = (view: Page) => ({
  pane: view.getByRole("region", { name: DARK_PARTS.pane }),
  subject: view.getByRole("heading", { name: DARK_PARTS.subject }),
  sender: view.getByText(DARK_PARTS.sender),
  reply: view.getByRole("link", { name: DARK_PARTS.reply }),
  compose: view.getByRole("dialog", { name: DARK_PARTS.compose }),
  editor: view.getByRole("textbox", { name: DARK_PARTS.editor }),
  body: view.getByText(DARK_PARTS.body),
  replyBar: view.getByRole("group", { name: DARK_PARTS.replyBar }),
  attachment: view.getByText(DARK_PARTS.attachment),
  star: view.getByRole("checkbox", { name: DARK_PARTS.star, exact: true }),
  starred: view.getByRole("checkbox", {
    name: DARK_PARTS.starred,
    exact: true,
  }),
});

/** What paints an attachment's tile, read from its name. */
const tileColours = (name: Locator) =>
  name.evaluate((element) => {
    const tile = element.closest(".aZo");
    const read = (selector: string, property: string) => {
      const part = tile?.querySelector(selector);

      return part ? getComputedStyle(part).getPropertyValue(property) : "";
    };

    return {
      link: read(".aQy", "background-color"),
      box: read(".aSG", "background-color"),
      bar: read(".aYy", "background-color"),
      name: getComputedStyle(element).color,
      size: read(".aYp", "color"),
      frame: read(".aVY", "border-top-color"),
      barEdge: read(".aYy", "border-top-color"),
    };
  });

/** The filter on the star a checkbox draws as its child's `::before`. */
const starFilter = (checkbox: Locator) =>
  checkbox.evaluate((element) =>
    element.firstElementChild
      ? getComputedStyle(element.firstElementChild, "::before").filter
      : ""
  );

/** What paints the compose window's parts, read from its dialog. */
const composeColours = (dialog: Locator) =>
  dialog.evaluate((element) => {
    const read = (selector: string, property: string, pseudo?: string) => {
      const part = element.querySelector(selector);

      return part
        ? getComputedStyle(part, pseudo).getPropertyValue(property)
        : "";
    };

    return {
      window: read(".aaZ", "background-color"),
      header: read(".l.m", "background-color"),
      title: read(".a3I", "color"),
      to: read("input.agP", "background-color"),
      hint: read("input.aoT", "color", "::placeholder"),
    };
  });

/** The compose window as the dark layer draws it, docked or maximised. */
const DARK_COMPOSE_COLOURS = {
  window: DARK.surface,
  header: DARK.raised,
  title: DARK.text,
  to: CLEAR,
  hint: DARK.secondary,
};

/** Gmail's own tile, which a renamed hook or a copy in mail keeps. */
const GMAIL_TILE = {
  link: WHITE,
  box: WHITE,
  bar: "rgb(245, 245, 245)",
  name: "rgb(119, 119, 119)",
  size: "rgb(170, 170, 170)",
  frame: "rgb(229, 229, 229)",
  barEdge: "rgb(229, 229, 229)",
};

/** Each copy of a part written in a body or a draft, as a sender can. */
const mimicked = (view: Page, name: string) =>
  view.getByRole("group", { name }).all();

/** Whether the stand-in's pane shows the dark theme or Gmail's own white. */
const paneBackground = (view: Page) =>
  style(parts(view).pane, "background-color");

/**
 * What every element in a body or a draft looks like, by the properties a
 * theme could reach, but `color-scheme`, which a card sets to opt mail in to
 * Chromium's auto dark, a change of paint that `dark-emails.e2e.ts` looks
 * at; under it Chromium also resolves a form control's own default colours
 * dark, so those are left out too.
 */
const mailFingerprint = (view: Page) =>
  view.evaluate(() => {
    const properties = [
      "color",
      "background-color",
      "border-top-color",
      "fill",
      "caret-color",
      "filter",
      "opacity",
      "font-size",
      "display",
      "width",
    ];

    return [
      ...document.querySelectorAll(
        ".a3s, .a3s *, [contenteditable], [contenteditable] *"
      ),
    ]
      .filter((element) => !element.matches("input, textarea, select, button"))
      .map((element) => {
        const computed = getComputedStyle(element);

        return properties
          .map((property) => computed.getPropertyValue(property))
          .join("|");
      });
  });

test("darkens each of Gmail's white surfaces while Gmail is Dark, keeping a body and a draft on a card of their own", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);

  await setDarkTheme(app, true);
  const each = parts(view);

  await openDarkThread(view, true);
  await expect.poll(() => paneBackground(view)).toBe(CLEAR);
  expect(await style(each.subject, "color")).toBe(DARK.text);
  expect(await style(each.sender, "color")).toBe(DARK.text);
  expect(await style(each.reply, "color")).toBe(DARK.text);
  // The compose window's own surface, a level in from its dialog.
  expect(
    await each.compose.evaluate(
      (dialog) =>
        getComputedStyle(dialog.children[1] as Element).backgroundColor
    )
  ).toBe(DARK.surface);
  // The cards' shade, which Chromium's auto dark lands on Gmail's surface.
  expect(await holderStyle(each.editor, "background-color", 1)).toBe(DARK.card);
  expect(await holderStyle(each.body, "background-color", 2)).toBe(DARK.card);
  expect(await style(each.body, "color")).toBe(DARK.cardText);
  expect(await style(each.replyBar, "box-shadow")).toBe("none");
  expect(await style(each.replyBar, "background-color")).toBe(DARK.surface);
  expect(await tileColours(each.attachment)).toStrictEqual({
    link: DARK.raised,
    box: DARK.raised,
    bar: DARK.raised,
    name: DARK.text,
    size: DARK.secondary,
    frame: DARK.divider,
    barEdge: DARK.divider,
  });
  expect(await starFilter(each.star)).toBe("invert(1)");
  expect(await starFilter(each.starred)).toBe("brightness(1.4)");
  await expect
    .poll(() => lastHooks(app), { timeout: 15_000 })
    .toMatchObject({
      darkPane: "matched",
      darkPaneEdge: "matched",
      darkAttachmentTile: "matched",
      darkAttachmentText: "matched",
      darkMessagePaint: "matched",
      darkPaneText: "matched",
      darkSubject: "matched",
      darkSender: "matched",
      darkCompose: "matched",
      darkReply: "matched",
      darkComposePills: "matched",
      darkComposeText: "matched",
      editorCard: "matched",
      bodyCard: "matched",
      darkMenu: "absent",
      darkDialog: "absent",
    });
});

test("darkens the maximised compose, which Gmail moves out of its dock, as the docked one, and the docked one again once it is put back", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);
  const compose = view.getByRole("dialog", { name: DARK_PARTS.compose });

  await setDarkTheme(app, true);
  await openDarkThread(view, true);
  await expect.poll(() => paneBackground(view)).toBe(CLEAR);
  expect(await composeColours(compose)).toStrictEqual(DARK_COMPOSE_COLOURS);

  await maximiseCompose(view, true);
  expect(
    await compose.evaluate((dialog) => dialog.closest(".AD") === null)
  ).toBe(true);
  expect(await composeColours(compose)).toStrictEqual(DARK_COMPOSE_COLOURS);

  await maximiseCompose(view, false);
  expect(await composeColours(compose)).toStrictEqual(DARK_COMPOSE_COLOURS);

  await setDarkTheme(app, false);
  await maximiseCompose(view, true);
  await expect.poll(() => paneBackground(view)).toBe(WHITE);
  expect(await composeColours(compose)).toMatchObject({
    header: "rgb(240, 244, 249)",
    hint: SUBJECT_HINT,
  });
});

/** A button's own background and its label's colour. */
const buttonColours = (button: Locator) =>
  button.evaluate((element) => ({
    background: getComputedStyle(element).backgroundColor,
    label: element.firstElementChild
      ? getComputedStyle(element.firstElementChild).color
      : "",
  }));

test("draws the label dialog's disabled Create as Gmail Dark's, its label then in the layer's text on Gmail's blue once a name is typed, and Cancel as a link", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);
  const dialog = view.getByRole("alertdialog", {
    name: DARK_PARTS.labelDialog,
  });
  const create = dialog.getByRole("button", { name: DARK_PARTS.create });

  await setDarkTheme(app, true);
  await openDarkThread(view, true);
  await expect.poll(() => paneBackground(view)).toBe(CLEAR);
  await openLabelDialog(view);

  expect(await style(dialog, "background-color")).toBe(DARK.surface);
  await expect(create).toBeDisabled();
  expect(await buttonColours(create)).toStrictEqual({
    background: DARK.hover,
    label: DARK.disabled,
  });
  expect(
    await buttonColours(dialog.getByRole("button", { name: DARK_PARTS.cancel }))
  ).toStrictEqual({ background: CLEAR, label: "rgb(168, 199, 250)" });

  await dialog.getByRole("textbox").fill("x");
  await expect(create).toBeEnabled();
  expect(await buttonColours(create)).toStrictEqual({
    background: "rgb(11, 87, 208)",
    label: DARK.text,
  });

  await setDarkTheme(app, false);
  await dialog.getByRole("textbox").fill("");
  await expect
    .poll(() => buttonColours(create))
    .toStrictEqual({
      background: "rgb(241, 243, 244)",
      label: "rgba(60, 64, 67, 0.38)",
    });
});

test("leaves Gmail's page as Gmail draws it while Gmail is not Dark, and darkens it from the next move once Gmail is", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);

  await setDarkTheme(app, true);
  const each = parts(view);

  await openDarkThread(view, false);
  await expect
    .poll(() => lastHooks(app), { timeout: 15_000 })
    .toMatchObject({ darkPane: "matched", bodyCard: "matched" });
  expect(await paneBackground(view)).toBe(WHITE);
  expect(await style(each.subject, "color")).toBe("rgb(31, 31, 31)");
  expect(await style(each.replyBar, "box-shadow")).toBe(REPLY_BAR_SHADOW);
  expect(await tileColours(each.attachment)).toStrictEqual(GMAIL_TILE);
  expect(await starFilter(each.star)).toBe("none");
  expect(await starFilter(each.starred)).toBe("none");
  expect(await holderStyle(each.body, "background-color", 2)).toBe(CLEAR);

  await setGmailDark(view, true);
  await expect.poll(() => paneBackground(view)).toBe(CLEAR);
  await setGmailDark(view, false);
  await expect.poll(() => paneBackground(view)).toBe(WHITE);
});

test("is off on a fresh profile, so Gmail's Dark page stays as Gmail draws it until the switch is turned on", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);

  await openDarkThread(view, true);
  await expect
    .poll(() => lastHooks(app), { timeout: 15_000 })
    .toMatchObject({ darkPane: "matched" });
  expect(await paneBackground(view)).toBe(WHITE);

  await setDarkTheme(app, true);
  await expect.poll(() => paneBackground(view)).toBe(CLEAR);
});

test("switches the dark theme off and on while the page stays loaded, changing nothing in a body or a draft", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);

  await setDarkTheme(app, true);

  await openDarkThread(view, true);
  await expect.poll(() => paneBackground(view)).toBe(CLEAR);
  await view.evaluate(() => {
    Reflect.set(window, "keptAcrossSwitches", true);
  });

  const on = await mailFingerprint(view);

  await setDarkTheme(app, false);
  await expect.poll(() => paneBackground(view)).toBe(WHITE);

  const off = await mailFingerprint(view);

  await setDarkTheme(app, true);
  await expect.poll(() => paneBackground(view)).toBe(CLEAR);

  expect(off.length).toBeGreaterThan(10);
  expect(on).toStrictEqual(off);
  // Mail written in Gmail's own classes keeps its own white and colours.
  expect(
    await holderStyle(
      view.getByRole("heading", { name: DARK_PARTS.mimic }),
      "background-color",
      1
    )
  ).toBe(WHITE);
  expect(
    await style(view.getByRole("heading", { name: DARK_PARTS.mimic }), "color")
  ).toBe("rgb(31, 31, 31)");

  const mimics = await mimicked(view, DARK_PARTS.mimicReplyBar);

  expect(mimics).toHaveLength(2);
  for (const bar of mimics) {
    // oxlint-disable-next-line no-await-in-loop -- one copy after the other
    expect(await style(bar, "box-shadow")).toBe(REPLY_BAR_SHADOW);
  }

  const tiles = await view.getByText(DARK_PARTS.mimicAttachment).all();

  expect(tiles).toHaveLength(2);
  for (const name of tiles) {
    // oxlint-disable-next-line no-await-in-loop -- one copy after the other
    expect(await tileColours(name)).toStrictEqual(GMAIL_TILE);
  }

  const headers = await view
    .getByRole("group", { name: DARK_PARTS.mimicComposeHeader })
    .all();

  expect(headers).toHaveLength(2);
  for (const header of headers) {
    // oxlint-disable-next-line no-await-in-loop -- one copy after the other
    expect(await style(header, "background-color")).toBe("rgb(240, 244, 249)");
  }

  const buttons = await view
    .getByRole("button", { name: DARK_PARTS.mimicButton })
    .all();

  expect(buttons).toHaveLength(2);
  for (const button of buttons) {
    // oxlint-disable-next-line no-await-in-loop -- one copy after the other
    expect(await buttonColours(button)).toStrictEqual({
      background: "rgb(241, 243, 244)",
      label: "rgba(60, 64, 67, 0.38)",
    });
  }

  const stars = await view
    .getByRole("checkbox", { name: DARK_PARTS.mimicStar })
    .all();

  expect(stars).toHaveLength(2);
  for (const star of stars) {
    // oxlint-disable-next-line no-await-in-loop -- one copy after the other
    expect(await starFilter(star)).toBe("none");
  }
  expect(
    await view.evaluate(() => Reflect.get(window, "keptAcrossSwitches"))
  ).toBe(true);
});

test("reports the pane broken when Gmail renames it in a thread, which then stays as Gmail draws it", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);

  await setDarkTheme(app, true);
  const { pane } = parts(view);

  await openDarkThread(view, true);
  await expect.poll(() => paneBackground(view)).toBe(CLEAR);
  await pane.evaluate((element) => {
    element.setAttribute("class", "nH a98 renamed");
    element.setAttribute("style", "background-color: rgb(255, 255, 255)");
    location.hash = "#inbox/t1/renamed";
  });

  await expect
    .poll(() => lastHooks(app), { timeout: 15_000 })
    .toMatchObject({ darkPane: "broken", bodyCard: "matched" });
  expect(await paneBackground(view)).toBe(WHITE);
});

test("reports the sender broken when Gmail renames it in a thread whose other pane text holds", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);

  await setDarkTheme(app, true);
  const { sender } = parts(view);

  await openDarkThread(view, true);
  await expect.poll(() => paneBackground(view)).toBe(CLEAR);
  await sender.evaluate((element) => {
    element.setAttribute("class", "renamed");
    location.hash = "#inbox/t1/renamed";
  });

  await expect
    .poll(() => lastHooks(app), { timeout: 15_000 })
    .toMatchObject({
      darkSender: "broken",
      darkSubject: "matched",
      darkPaneText: "matched",
    });
});

const CARDS = [
  {
    card: "bodyCard",
    what: "a body",
    at: ".ii.gt",
    renamed: "renamed gt",
    back: "ii gt",
  },
  {
    card: "editorCard",
    what: "the editor",
    at: "td.Ap",
    renamed: "renamed",
    back: "Ap",
  },
] as const;

for (const { card, what, at, renamed, back } of CARDS) {
  test(`takes the whole dark theme off while ${what} shows outside its card, and puts it back once inside again`, async ({
    app,
    standIn,
  }) => {
    const view = await findPage(app, standIn.url);

    await setDarkTheme(app, true);
    const setClass = (selector: string, value: string, hash: string) =>
      view.evaluate(
        ([match, name, next]) => {
          document.querySelector(match)?.setAttribute("class", name);
          location.hash = next;
        },
        [selector, value, hash] as const
      );

    await openDarkThread(view, true);
    await expect.poll(() => paneBackground(view)).toBe(CLEAR);

    await setClass(at, renamed, "#inbox/t1/renamed");
    await expect
      .poll(() => lastHooks(app), { timeout: 15_000 })
      .toMatchObject({ [card]: "broken" });
    await expect.poll(() => paneBackground(view)).toBe(WHITE);

    await setClass(".renamed", back, "#inbox/t1");
    await expect
      .poll(() => lastHooks(app), { timeout: 15_000 })
      .toMatchObject({ [card]: "matched" });
    await expect.poll(() => paneBackground(view)).toBe(CLEAR);
  });
}
