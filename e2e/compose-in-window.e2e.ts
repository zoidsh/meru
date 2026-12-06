import type { ElectronApplication, Page } from "@playwright/test";

import { expect, findPage, test } from "./lib/app.ts";
import {
  COMPOSES_OPENED,
  COMPOSE_OPENED,
  DRAFT_LABEL,
  POPOUT_PATH,
} from "./lib/stand-in.ts";

const setComposeInWindow = (app: ElectronApplication, on: boolean) =>
  app.evaluate(async (_electron, value) => {
    const settings = Reflect.get(globalThis, "meruTestSettings") as {
      set: (key: string, value: unknown) => Promise<void>;
    };

    await settings.set("openComposeInNewWindow", value);
  }, on);

/** Whether the page's check has seen Compose, so the table holds its hook. */
const buttonMatched = (app: ElectronApplication) =>
  app.evaluate(() =>
    (
      Reflect.get(globalThis, "meruTestGmailPage") as {
        health: { hooks: Record<string, string> }[];
      }
    ).health.some(({ hooks }) => hooks.composeButton === "matched")
  );

/** What the page opened for each new email, in order, as it says them. */
const opened = (page: Page) =>
  page.getByRole("list", { name: COMPOSES_OPENED }).getByRole("listitem");

const composeButton = (page: Page) =>
  page.getByRole("button", { name: "Compose", exact: true });

const clearOpened = (page: Page) =>
  page.evaluate((name) => {
    document.querySelector(`[aria-label="${name}"]`)?.replaceChildren();
  }, COMPOSES_OPENED);

/** Gmail's compose pop-outs open, each a window of its own. */
const popOuts = (app: ElectronApplication, base: string) =>
  app
    .windows()
    .filter((page) => page.url().startsWith(`${base}${POPOUT_PATH.slice(1)}`));

test("with the switch on, a real click, Enter and Space on Compose and a real c each open one pop-out and no docked compose, a c in a field types, and it applies with no reload; off, a click docks", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);
  const { popOut, docked } = COMPOSE_OPENED;

  await expect.poll(() => buttonMatched(app), { timeout: 15_000 }).toBe(true);
  await view.evaluate(() => {
    Reflect.set(window, "keptAcrossSwitches", true);
  });

  await composeButton(view).click();
  await expect(opened(view)).toHaveText([docked]);
  expect(popOuts(app, standIn.url)).toHaveLength(0);

  await setComposeInWindow(app, true);
  await expect
    .poll(async () => {
      await composeButton(view).click();

      return opened(view).last().textContent();
    })
    .toBe(popOut);
  await expect.poll(() => popOuts(app, standIn.url).length).toBe(1);
  await clearOpened(view);

  await composeButton(view).click();
  await composeButton(view).focus();
  await view.keyboard.press("Enter");
  await view.keyboard.press("Space");
  await view.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
  await view.keyboard.press("c");
  await expect(opened(view)).toHaveText([popOut, popOut, popOut, popOut]);
  await expect.poll(() => popOuts(app, standIn.url).length).toBe(5);

  const field = view.getByRole("textbox", { name: DRAFT_LABEL });

  await field.focus();
  await view.keyboard.press("c");
  await expect(field).toHaveValue("c");

  // Gmail's own #compose, which no button or key asked for, stays docked.
  await view.evaluate(() => {
    location.hash = "#compose";
  });
  await expect(opened(view)).toHaveText([
    popOut,
    popOut,
    popOut,
    popOut,
    docked,
  ]);
  expect(popOuts(app, standIn.url)).toHaveLength(5);
  expect(
    await view.evaluate(() => Reflect.get(window, "keptAcrossSwitches"))
  ).toBe(true);

  // A pop-out has no Compose of Gmail's, and nothing of this acts there.
  const [first] = popOuts(app, standIn.url);

  if (!first) {
    throw new Error("No pop-out opened");
  }

  await first.waitForLoadState("load");
  await composeButton(first).click();
  await first.keyboard.press("c");
  await expect(opened(first)).toHaveText([docked, docked]);

  await setComposeInWindow(app, false);
  await clearOpened(view);
  await expect
    .poll(async () => {
      await composeButton(view).click();

      return opened(view).last().textContent();
    })
    .toBe(docked);
});
