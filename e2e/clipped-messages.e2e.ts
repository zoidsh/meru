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
import { openSection, openSettings, switchNamed } from "./lib/settings.ts";
import {
  CLIPPED_MESSAGES,
  CLIPPED_PARTS,
  ELSEWHERE_URL,
  openClippedThread,
} from "./lib/stand-in.ts";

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
        // The print view's header, subject and address rows, each a cell of
        // text alone, any one still shown.
        headerShown: [...(shown?.querySelectorAll("td") ?? [])].some(
          (cell) => !cell.firstElementChild && cell.checkVisibility()
        ),
        sized:
          shown !== null &&
          Math.round(frame.getBoundingClientRect().height) ===
            shown.documentElement.scrollHeight,
      };
    })
  );

const SHOWN = {
  sandbox: "allow-same-origin allow-popups",
  shown: true,
  message: `#${CLIPPED_MESSAGES.served}`,
  view: "lg",
  text: [CLIPPED_PARTS.fullText, CLIPPED_PARTS.link],
  headerShown: false,
  sized: true,
};

const clippedText = (gmail: Page, id: string) =>
  gmail.getByText(`${CLIPPED_PARTS.clippedText} ${id}`);

/** Gmail's link below each clipped body; the stand-in's page has one of its own. */
const notices = (gmail: Page) =>
  gmail.getByRole("listitem").getByRole("link", { name: CLIPPED_PARTS.notice });

/** Where the link in the frame is, on the page, once scrolled into view. */
const linkInFrame = (gmail: Page) =>
  gmail.evaluate((name) => {
    const frame = document.querySelector("iframe");
    const link = [...(frame?.contentDocument?.links ?? [])].find(
      (each) => each.textContent === name
    );

    frame?.scrollIntoView({ block: "start" });

    const outer = frame?.getBoundingClientRect();
    const inner = link?.getBoundingClientRect();

    return {
      x: (outer?.left ?? 0) + (inner?.left ?? 0) + (inner?.width ?? 0) / 2,
      y: (outer?.top ?? 0) + (inner?.top ?? 0) + (inner?.height ?? 0) / 2,
    };
  }, CLIPPED_PARTS.link);

const windowCount = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

const askedLinks = (app: ElectronApplication) =>
  app.evaluate(
    () =>
      (
        Reflect.get(globalThis, "meruTestLinkPrompts") as
          | { asked: { detail: string }[] }
          | undefined
      )?.asked.map(({ detail }) => detail) ?? []
  );

test("on, a clipped message shows in full in a sandboxed frame in place of Gmail's cut body, a link in it leaves through the link path while the frame stays, and off restores Gmail's body", async ({
  app,
  standIn,
}) => {
  const gmail = await findPage(app, standIn.url);

  await stubSystemBrowser(app);
  await openClippedThread(gmail, [CLIPPED_MESSAGES.served]);

  const page = await openGmailSettings(app);

  await expect(switchNamed(page, LABEL)).toHaveAccessibleDescription(
    'Shows long emails in full instead of Gmail\'s "View entire message" link.'
  );
  await switchNamed(page, LABEL).click();

  await expect.poll(() => frames(gmail)).toStrictEqual([SHOWN]);
  await expect(clippedText(gmail, CLIPPED_MESSAGES.served)).toBeHidden();
  await expect(notices(gmail)).toBeHidden();

  const windows = await windowCount(app);
  const { x, y } = await linkInFrame(gmail);

  await gmail.mouse.click(x, y);
  // Asked as a link in a message is, then opened in the default browser.
  await expect
    .poll(() => readOpenedExternally(app))
    .toStrictEqual([ELSEWHERE_URL]);
  expect(await askedLinks(app)).toStrictEqual([ELSEWHERE_URL]);
  expect(await windowCount(app)).toBe(windows);
  expect(await frames(gmail)).toStrictEqual([SHOWN]);

  // Nothing moves the frame off its print view: a place it is sent is
  // refused and leaves as a link would.
  await gmail.evaluate((url) => {
    document.querySelector("iframe")?.setAttribute("src", url);
  }, ELSEWHERE_URL);
  await expect
    .poll(() => readOpenedExternally(app))
    .toStrictEqual([ELSEWHERE_URL, ELSEWHERE_URL]);
  expect(await frames(gmail)).toStrictEqual([SHOWN]);
  expect(await windowCount(app)).toBe(windows);

  await switchNamed(page, LABEL).click();
  await expect.poll(() => frames(gmail)).toStrictEqual([]);
  await expect(clippedText(gmail, CLIPPED_MESSAGES.served)).toBeVisible();
  await expect(notices(gmail)).toBeVisible();
});

test("a message whose print view fails to load keeps Gmail's body and link, beside one that shows", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeSettings(userDataDir, { loadClippedMessages: true });

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);

  await openClippedThread(gmail, [
    CLIPPED_MESSAGES.failing,
    CLIPPED_MESSAGES.served,
  ]);

  await expect.poll(() => frames(gmail)).toStrictEqual([SHOWN]);
  await expect(clippedText(gmail, CLIPPED_MESSAGES.failing)).toBeVisible();
  await expect(clippedText(gmail, CLIPPED_MESSAGES.served)).toBeHidden();
  // The failing message's alone: the other is hidden with its body.
  await expect(notices(gmail)).toHaveAttribute(
    "href",
    new RegExp(`permmsgid=${CLIPPED_MESSAGES.failing}$`, "u")
  );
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
    .poll(() =>
      app.evaluate(() =>
        (
          Reflect.get(globalThis, "meruTestGmailPage") as {
            health: { hooks: Record<string, string> }[];
          }
        ).health.some(({ hooks }) => hooks.clipped === "matched")
      )
    )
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
