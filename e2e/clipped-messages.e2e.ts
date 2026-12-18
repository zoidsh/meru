import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication, Page } from "@playwright/test";

import { DAY } from "#core/entitlement.ts";

import {
  NO_TRIAL,
  expect,
  findPage,
  readOpenedExternally,
  stubSystemBrowser,
  test,
  writeSettings,
} from "./lib/app.ts";
import { paintedGrey } from "./lib/paint.ts";
import { openSection, openSettings, switchNamed } from "./lib/settings.ts";
import { THEMES, onlyWithShots, shootWindow, shotPath } from "./lib/shots.ts";
import {
  CLIPPED_MESSAGES,
  CLIPPED_PARTS,
  clippedLinks,
  openClippedThread,
  refreshedTimes,
  setGmailDark,
} from "./lib/stand-in.ts";
import type { StandIn } from "./lib/stand-in.ts";

const LABEL = "Load clipped messages";

const openGmailSettings = async (app: ElectronApplication) => {
  const page = await openSettings(app);

  await openSection(page, "Gmail");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Gmail");

  return page;
};

/**
 * Each frame in Gmail's page, read from the page itself: the frame's
 * scripts are off, so nothing can be asked of it from inside.
 */
const frames = (gmail: Page) =>
  gmail.evaluate(() =>
    [...document.querySelectorAll("iframe")].map((frame) => {
      const shown = frame.contentDocument;

      return {
        sandbox: frame.getAttribute("sandbox"),
        shown: Object.hasOwn(frame.dataset, "meruShown"),
        message:
          frame.closest<HTMLElement>("[data-message-id]")?.dataset.messageId,
        view: shown ? new URL(shown.URL).searchParams.get("view") : null,
        text: [...(shown?.querySelectorAll("p") ?? [])].map(
          (paragraph) => paragraph.textContent
        ),
        targets: shown?.querySelectorAll("[target]").length,
        // The print view's header, subject and address rows, each a cell of
        // text alone, any one still shown.
        headerShown: [...(shown?.querySelectorAll("td") ?? [])].some(
          (cell) => !cell.firstElementChild && cell.checkVisibility()
        ),
        // A frame between documents holds one with no root yet.
        sized:
          Math.round(frame.getBoundingClientRect().height) ===
          shown?.documentElement?.scrollHeight,
      };
    })
  );

const linksOf = (standIn: StandIn) =>
  clippedLinks({
    gmail: standIn.url,
    drive: standIn.driveUrl,
    signIn: `${new URL(standIn.signInUrl).origin}/`,
  });

/** A served message's frame, shown. */
const shownFrame = (standIn: StandIn, id = CLIPPED_MESSAGES.served) => ({
  sandbox: "allow-same-origin",
  shown: true,
  message: `#${id}`,
  view: "lg",
  text: [CLIPPED_PARTS.fullText, ...Object.keys(linksOf(standIn))],
  // Taken from every link, so a click navigates the frame.
  targets: 0,
  headerShown: false,
  sized: true,
});

const clippedText = (gmail: Page, id: string) =>
  gmail.getByText(`${CLIPPED_PARTS.clippedText} ${id}`);

/** Gmail's link below each clipped body; the stand-in's page has one of its own. */
const notices = (gmail: Page) =>
  gmail.getByRole("listitem").getByRole("link", { name: CLIPPED_PARTS.notice });

/**
 * Clicks the link of that name in the first frame as a pointer would, at its
 * place on the page once scrolled into view: the frame's scripts are off,
 * and its document is reached only from the page.
 */
const clickInFrame = async (
  gmail: Page,
  name: string,
  button: "left" | "middle" = "left"
) => {
  const { x, y } = await gmail.evaluate((text) => {
    const frame = document.querySelector("iframe");
    const link = [...(frame?.contentDocument?.links ?? [])].find(
      (each) => each.textContent === text
    );

    link?.scrollIntoView({ block: "center" });

    const outer = frame?.getBoundingClientRect();
    const inner = link?.getBoundingClientRect();

    return {
      x: (outer?.left ?? 0) + (inner?.left ?? 0) + (inner?.width ?? 0) / 2,
      y: (outer?.top ?? 0) + (inner?.top ?? 0) + (inner?.height ?? 0) / 2,
    };
  }, name);

  await gmail.mouse.click(x, y, { button });
};

/** Every window, tab and pop-up of Meru's, a profile's tab among them. */
const contentsCount = (app: ElectronApplication) =>
  app.evaluate(
    ({ BrowserWindow, webContents }) =>
      `${BrowserWindow.getAllWindows().length} windows, ${webContents.getAllWebContents().length} web contents`
  );

interface HealthReport {
  views: string[];
  hooks: Record<string, string>;
}

/** Whether main took a health report from a Gmail page that is `found`. */
const reported = async (
  app: ElectronApplication,
  found: (report: HealthReport) => boolean
) => {
  const reports = await app.evaluate(
    () =>
      (
        Reflect.get(globalThis, "meruTestGmailPage") as {
          health: HealthReport[];
        }
      ).health
  );

  return reports.some(found);
};

const askedLinks = (app: ElectronApplication) =>
  app.evaluate(
    () =>
      (
        Reflect.get(globalThis, "meruTestLinkPrompts") as
          | { asked: { detail: string }[] }
          | undefined
      )?.asked.map(({ detail }) => detail) ?? []
  );

test("on, a clipped message shows in full in a sandboxed frame in place of Gmail's cut body, each link in it opens in the default browser on a click or a middle click, never as a tab, window or profile, while the frame stays, a collapsed one is framed as it is expanded, each frame is named, and off restores Gmail's bodies", async ({
  app,
  standIn,
}) => {
  const gmail = await findPage(app, standIn.url);
  const shown = shownFrame(standIn);
  const links = linksOf(standIn);
  const opened = [...Object.values(links), links[CLIPPED_PARTS.link]];

  await stubSystemBrowser(app);
  await openClippedThread(
    gmail,
    [CLIPPED_MESSAGES.served],
    CLIPPED_MESSAGES.collapsed
  );

  const page = await openGmailSettings(app);

  await expect(switchNamed(page, LABEL)).toHaveAccessibleDescription(
    'Shows long emails in full instead of Gmail\'s "View entire message" link.'
  );
  await switchNamed(page, LABEL).click();

  await expect.poll(() => frames(gmail)).toStrictEqual([shown]);
  await expect(clippedText(gmail, CLIPPED_MESSAGES.served)).toBeHidden();
  await expect(notices(gmail)).toBeHidden();
  await expect(gmail.getByTitle("Entire message")).toBeVisible();

  const contents = await contentsCount(app);

  // The page moving the frame, to a page of its own origin that its
  // `frame-src` lets through, is refused, and is no link to open.
  await gmail.evaluate((url) => {
    document.querySelector("iframe")?.setAttribute("src", url);
  }, standIn.url);

  for (const name of Object.keys(links)) {
    // oxlint-disable-next-line no-await-in-loop -- one pointer, one click at a time
    await clickInFrame(gmail, name);
  }

  await clickInFrame(gmail, CLIPPED_PARTS.link, "middle");

  // Each asked as a link in a message is, then opened in the default
  // browser: a site elsewhere, Drive, Add another account, Gmail's compose,
  // another message's print view and an address alike, and a middle click
  // as a click.
  await expect.poll(() => readOpenedExternally(app)).toStrictEqual(opened);
  expect(await askedLinks(app)).toStrictEqual(opened);
  expect(await contentsCount(app)).toBe(contents);
  expect(await frames(gmail)).toStrictEqual([shown]);

  // The page's checks after its move to the thread are done, since a check
  // reports only once it schedules no other, so only the press can frame
  // the message expanded next.
  await expect
    .poll(() => reported(app, ({ views }) => views.includes("thread")))
    .toBe(true);
  // Expanding a message is no move within Gmail and no catch-up.
  await gmail.evaluate(() => {
    navigation.addEventListener("currententrychange", () => {
      Reflect.set(globalThis, "meruTestMoves", true);
    });
  });
  await gmail.getByText(CLIPPED_PARTS.collapsed).click();
  await expect
    .poll(() => frames(gmail), { timeout: 2000 })
    .toStrictEqual([shown, shownFrame(standIn, CLIPPED_MESSAGES.collapsed)]);
  await expect(clippedText(gmail, CLIPPED_MESSAGES.collapsed)).toBeHidden();
  expect(
    await gmail.evaluate(() => [
      location.hash,
      Reflect.get(globalThis, "meruTestMoves"),
    ])
  ).toStrictEqual(["#inbox/t1", undefined]);
  await expect(gmail.getByText(refreshedTimes(0))).toBeAttached();

  await switchNamed(page, LABEL).click();
  await expect.poll(() => frames(gmail)).toStrictEqual([]);
  await expect(clippedText(gmail, CLIPPED_MESSAGES.served)).toBeVisible();
  await expect(clippedText(gmail, CLIPPED_MESSAGES.collapsed)).toBeVisible();
  await expect(notices(gmail).filter({ visible: true })).toHaveCount(2);
});

test("a message whose print view fails to load, or redirects, even to another print view, keeps Gmail's body and link, beside one that shows", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeSettings(userDataDir, { loadClippedMessages: true });

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);

  await stubSystemBrowser(app);
  await openClippedThread(gmail, [
    CLIPPED_MESSAGES.failing,
    CLIPPED_MESSAGES.redirecting,
    CLIPPED_MESSAGES.served,
  ]);

  await expect.poll(() => frames(gmail)).toStrictEqual([shownFrame(standIn)]);
  await expect(clippedText(gmail, CLIPPED_MESSAGES.failing)).toBeVisible();
  await expect(clippedText(gmail, CLIPPED_MESSAGES.redirecting)).toBeVisible();
  await expect(clippedText(gmail, CLIPPED_MESSAGES.served)).toBeHidden();
  // The two kept messages' alone: the other is hidden with its body.
  await expect(notices(gmail)).toHaveCount(2);
  expect(await readOpenedExternally(app)).toStrictEqual([]);
});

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

/** `DARK.card`, `rgb(230, 230, 230)`, as Chromium's auto dark paints it. */
const CARD_PAINTED = 46;

test("a shown message's frame is clear in its body's card, so under the dark layer it reads the card's shade, and under Gmail's light theme Gmail's white, as the card of a body beside it does", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeSettings(userDataDir, {
    loadClippedMessages: true,
    extendDarkTheme: true,
  });

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);

  await gmail.evaluate(() => {
    document.body.style.backgroundColor = "rgb(17, 17, 17)";
  });
  await openClippedThread(gmail, [
    CLIPPED_MESSAGES.served,
    CLIPPED_MESSAGES.failing,
  ]);
  await expect.poll(() => frames(gmail)).toStrictEqual([shownFrame(standIn)]);
  await expect.poll(() => debuggerAttached(app, standIn.url)).toBe(true);

  // Right of the message's short lines, where only its canvas is drawn.
  const frame = gmail.getByTitle("Entire message");
  const card = clippedText(gmail, CLIPPED_MESSAGES.failing);
  const greys = async () => [
    await paintedGrey(app, gmail, frame, 0.9),
    await paintedGrey(app, gmail, card, 0.9),
  ];

  // Within 3 of it, `closeTo`'s digits being half the margin's tenth power.
  const onCard = expect.closeTo(CARD_PAINTED, -Math.log10(6));

  await expect.poll(greys).toStrictEqual([onCard, onCard]);

  await setGmailDark(gmail, false);
  await expect.poll(() => debuggerAttached(app, standIn.url)).toBe(false);
  await expect.poll(greys).toStrictEqual([255, 255]);
});

test("a shown message's frame stays white under its black text while Gmail is Dark and the dark layer is off", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeSettings(userDataDir, {
    loadClippedMessages: true,
    extendDarkTheme: false,
  });

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);

  await gmail.evaluate(() => {
    document.body.style.backgroundColor = "rgb(17, 17, 17)";
  });
  await openClippedThread(gmail, [CLIPPED_MESSAGES.served]);
  await expect.poll(() => frames(gmail)).toStrictEqual([shownFrame(standIn)]);

  const frame = gmail.getByTitle("Entire message");

  expect(await paintedGrey(app, gmail, frame, 0.9)).toBe(255);
  expect(
    await frame.evaluate((element) => {
      const body = (element as HTMLIFrameElement).contentDocument?.body;

      return body ? getComputedStyle(body).color : "";
    })
  ).toBe("rgb(0, 0, 0)");
});

test.describe("pictures", () => {
  test.beforeEach(onlyWithShots);

  for (const theme of THEMES) {
    test(`a clipped message's frame beside a body's card under Gmail's Dark, Meru's theme ${theme}`, async ({
      launchApp,
      userDataDir,
      standIn,
    }) => {
      await writeSettings(userDataDir, {
        loadClippedMessages: true,
        extendDarkTheme: true,
        theme,
      });

      const app = await launchApp();
      const gmail = await findPage(app, standIn.url);
      const shell = await findPage(app, "meru-app://shell");

      await shell.emulateMedia({ colorScheme: theme });
      await gmail.evaluate(() => {
        document.body.style.backgroundColor = "rgb(17, 17, 17)";
      });
      await openClippedThread(gmail, [
        CLIPPED_MESSAGES.failing,
        CLIPPED_MESSAGES.served,
      ]);
      await expect
        .poll(() => frames(gmail))
        .toStrictEqual([shownFrame(standIn)]);
      await expect.poll(() => debuggerAttached(app, standIn.url)).toBe(true);
      await gmail.getByTitle("Entire message").scrollIntoViewIfNeeded();
      await shootWindow(
        app,
        shell,
        shotPath("dark-leftovers-clipped-frame", theme)
      );
    });
  }
});

test("the free version frames no clipped message, shows the switch as a Pro row, and keeps it stored on", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeSettings(userDataDir, { loadClippedMessages: true });
  // A trial the entitlement's stand-in remembers as ended.
  await writeFile(
    path.join(userDataDir, "entitlement-stub.json"),
    JSON.stringify({ trialStartedAt: Date.now() - 15 * DAY, licenses: {} })
  );

  const app = await launchApp(NO_TRIAL);
  const gmail = await findPage(app, standIn.url);

  await openClippedThread(gmail, [CLIPPED_MESSAGES.served]);
  // The page's check has looked at the thread: a frame would be added there.
  await expect
    .poll(() => reported(app, ({ hooks }) => hooks.clipped === "matched"))
    .toBe(true);

  const page = await openGmailSettings(app);

  await expect(switchNamed(page, LABEL)).toBeDisabled();
  await expect(switchNamed(page, LABEL)).not.toBeChecked();
  await expect(
    page.getByRole("button", { name: `Meru Pro ${LABEL}`, exact: true })
  ).toBeVisible();
  expect(await frames(gmail)).toStrictEqual([]);
  await expect(clippedText(gmail, CLIPPED_MESSAGES.served)).toBeVisible();
  await expect(notices(gmail)).toBeVisible();
  expect(
    JSON.parse(await readFile(path.join(userDataDir, "settings.json"), "utf-8"))
  ).toMatchObject({ loadClippedMessages: true });
});
