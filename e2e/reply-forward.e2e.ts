import type { ElectronApplication, Page } from "@playwright/test";

import { expect, findPage, test, writeSettings } from "./lib/app.ts";
import {
  POPOUT_PATH,
  REPLIES_OPENED,
  REPLY_LINKS,
  openThread,
  replyOpened,
  showReplyRow,
} from "./lib/stand-in.ts";

const setSetting = (app: ElectronApplication, key: string, on: boolean) =>
  app.evaluate(
    async (_electron, [name, value]) => {
      const settings = Reflect.get(globalThis, "meruTestSettings") as {
        set: (key: string, value: unknown) => Promise<void>;
      };

      await settings.set(name, value);
    },
    [key, on] as const
  );

const setDocking = (app: ElectronApplication, on: boolean) =>
  setSetting(app, "replyForwardInPopOut", on);

/** Gmail's pop-out windows open, which no reply opens. */
const popOuts = (app: ElectronApplication) =>
  app.windows().filter((page) => page.url().includes(POPOUT_PATH));

/** The replies the stand-in opened, in order, as it says them. */
const opened = (view: Page) =>
  view.getByRole("list", { name: REPLIES_OPENED }).getByRole("listitem");

const link = (view: Page, name: string) =>
  view.getByRole("link", { name, exact: true });

const HEADER_REPLY = `${REPLY_LINKS.reply} from the header`;

/** Whether the page's check has seen the row, so its listener is surely in. */
const rowMatched = (app: ElectronApplication) =>
  app.evaluate(() =>
    (
      Reflect.get(globalThis, "meruTestGmailPage") as {
        health: { hooks: Record<string, string> }[];
      }
    ).health.some(({ hooks }) => hooks.replyRow === "matched")
  );

test("Reply and Forward below a thread open inline while the setting is off and docked once it is on, a person's Shift click passes once, a Control or Command click is left alone, and the header's Reply is left alone", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);

  await openThread(view, 2);
  await showReplyRow(view, 2);
  await expect.poll(() => rowMatched(app), { timeout: 15_000 }).toBe(true);
  await view.evaluate(() => {
    Reflect.set(window, "keptAcrossSwitches", true);
  });

  await link(view, REPLY_LINKS.reply).click();
  await link(view, REPLY_LINKS.forward).click();
  await expect(opened(view)).toHaveText([
    replyOpened(REPLY_LINKS.reply, false),
    replyOpened(REPLY_LINKS.forward, false),
  ]);

  await setDocking(app, true);
  await expect
    .poll(async () => {
      await link(view, REPLY_LINKS.reply).click();

      return opened(view).last().textContent();
    })
    .toBe(replyOpened(REPLY_LINKS.reply, true));
  await view.evaluate(() => {
    document.querySelector('[aria-label="Replies opened"]')?.replaceChildren();
  });

  await link(view, REPLY_LINKS.reply).click();
  await link(view, REPLY_LINKS.forward).click();
  await link(view, REPLY_LINKS.forward).click({ modifiers: ["Shift"] });
  // Held for a modifier of its own, Gmail's to answer, so it is not docked.
  await link(view, REPLY_LINKS.forward).click({ modifiers: ["ControlOrMeta"] });
  await link(view, HEADER_REPLY).click();
  await expect(opened(view)).toHaveText([
    replyOpened(REPLY_LINKS.reply, true),
    replyOpened(REPLY_LINKS.forward, true),
    replyOpened(REPLY_LINKS.forward, true),
    replyOpened(REPLY_LINKS.forward, false),
    replyOpened(HEADER_REPLY, false),
  ]);

  // Off again, with no reload, a click opens inline once more, Compose in a
  // new window, switched on first and so applied by then, taking no reply.
  await setSetting(app, "openComposeInNewWindow", true);
  await setDocking(app, false);
  await expect
    .poll(async () => {
      await link(view, REPLY_LINKS.forward).click();

      return opened(view).last().textContent();
    })
    .toBe(replyOpened(REPLY_LINKS.forward, false));
  expect(
    await view.evaluate(() => Reflect.get(window, "keptAcrossSwitches"))
  ).toBe(true);
  expect(popOuts(app)).toStrictEqual([]);
});

test("on at launch, each of a three-link row's Reply, Reply all and Forward opens docked, and a thread with no row is untouched, Compose in a new window on as well", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeSettings(userDataDir, {
    replyForwardInPopOut: true,
    openComposeInNewWindow: true,
  });

  const app = await launchApp();
  const view = await findPage(app, standIn.url);

  await openThread(view, 1);
  await showReplyRow(view, 3);
  await expect.poll(() => rowMatched(app), { timeout: 15_000 }).toBe(true);

  for (const name of Object.values(REPLY_LINKS)) {
    // oxlint-disable-next-line no-await-in-loop -- one click after another, in order
    await link(view, name).click();
  }

  await link(view, HEADER_REPLY).click();
  await expect(opened(view)).toHaveText([
    ...Object.values(REPLY_LINKS).map((name) => replyOpened(name, true)),
    replyOpened(HEADER_REPLY, false),
  ]);

  // As on a thread holding a draft, which has no row.
  await view.evaluate(() => {
    document.querySelector(".amn")?.remove();
    document.querySelector('[aria-label="Replies opened"]')?.replaceChildren();
  });
  await link(view, HEADER_REPLY).click();
  await link(view, HEADER_REPLY).click({ modifiers: ["Shift"] });
  await expect(opened(view)).toHaveText([
    replyOpened(HEADER_REPLY, false),
    replyOpened(HEADER_REPLY, true),
  ]);
  expect(popOuts(app)).toStrictEqual([]);
});
