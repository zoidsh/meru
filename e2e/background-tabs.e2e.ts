// A background tab, opened by a middle click on a Google app button: the
// front page keeps the screen and the focus while the new tab loads hidden.
import type { ElectronApplication, Page } from "@playwright/test";
import { delay } from "es-toolkit";

import {
  SHELL_URL,
  expect,
  findPage,
  readState,
  readViews,
  test,
  writeSettings,
  writeState,
} from "./lib/app.ts";
import { CALENDAR_TITLE } from "./lib/stand-in.ts";

/** Lets `document.hasFocus()` in the page say whether it holds the real focus. */
const followRealFocus = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page);

  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });

  return () => page.evaluate(() => document.hasFocus());
};

/** From now on, notes each text the sidebar's last tab shows, in order. */
const recordLastTab = (shell: Page) =>
  shell.evaluate(() => {
    const seen: string[] = [];

    Reflect.set(window, "lastTabTexts", seen);
    new MutationObserver(() => {
      const tabs = document.querySelectorAll('[role="tablist"] [role="tab"]');
      const text = [...tabs].at(-1)?.textContent ?? "";

      if (tabs.length > 1 && seen.at(-1) !== text) {
        seen.push(text);
      }
    }).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });

/**
 * Gives the shell's page Chromium's focus from main, as a press on it would
 * for real; a Playwright click in the shell never takes it from a page.
 */
const focusShell = (app: ElectronApplication) =>
  app.evaluate(({ webContents }, shellUrl) => {
    webContents
      .getAllWebContents()
      .find((contents) => contents.getURL().startsWith(shellUrl))
      ?.focus();
  }, SHELL_URL);

const lastTabTexts = (shell: Page) =>
  shell.evaluate(() => Reflect.get(window, "lastTabTexts") as string[]);

const selectedTabId = async (userDataDir: string) => {
  const {
    profiles: [profile],
  } = await readState<{ profiles: { selectedTabId: string }[] }>(userDataDir);

  return profile?.selectedTabId;
};

test("a middle click on a Google app button keeps the front page and its focus, adds the tab to the sidebar loading then titled, loads its page hidden, and a restart keeps it as an ordinary tab", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "gmail",
        titlebarApps: ["calendar"],
      },
    ],
    selectedProfileId: "p",
  });
  await writeSettings(userDataDir, { titlebarAppsPlacement: "titlebar" });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const gmail = await findPage(app, standIn.url);
  const gmailHasFocus = await followRealFocus(gmail);
  const tabList = shell.getByRole("tablist", { name: "Tabs" });
  const calendarTab = tabList.getByRole("tab", { name: CALENDAR_TITLE });

  const shellHasFocus = await followRealFocus(shell);
  const button = shell
    .getByRole("banner", { name: "Title bar" })
    .getByRole("button", { name: "Calendar", exact: true });

  await gmail.getByRole("link", { name: "Open Calendar" }).focus();
  await expect.poll(gmailHasFocus).toBe(true);
  await expect(tabList).toHaveCount(0);

  // A press opens nothing, so the focus stays where the press put it.
  await focusShell(app);
  await expect.poll(shellHasFocus).toBe(true);
  await expect.poll(gmailHasFocus).toBe(false);
  await button.click({ button: "right" });
  await delay(500);
  expect(await shellHasFocus()).toBe(true);
  expect(await gmailHasFocus()).toBe(false);
  await expect(tabList).toHaveCount(0);

  await recordLastTab(shell);
  await button.click({ button: "middle" });

  await expect(calendarTab).toBeVisible();
  await expect(calendarTab).toHaveAttribute("aria-selected", "false");
  await expect.poll(() => lastTabTexts(shell)).toContain(CALENDAR_TITLE);

  const texts = await lastTabTexts(shell);

  expect(texts.findIndex((text) => text.includes("Loading"))).toBeLessThan(
    texts.indexOf(CALENDAR_TITLE)
  );
  expect(texts.findIndex((text) => text.includes("Loading"))).not.toBe(-1);
  await expect.poll(gmailHasFocus).toBe(true);
  await expect
    .poll(async () => {
      const { views } = await readViews(app);

      return views.map(({ url, visible }) => [url, visible]);
    })
    .toStrictEqual([
      [standIn.url, true],
      [standIn.calendarUrl, false],
    ]);
  expect(standIn.requests().calendar).toBe(1);
  await expect.poll(() => selectedTabId(userDataDir)).toBe("gmail");

  // The same from the keyboard, the focus on the button.
  await focusShell(app);
  await expect.poll(gmailHasFocus).toBe(false);
  await button.focus();
  await button.press("ControlOrMeta+Enter");
  await expect(calendarTab).toHaveCount(2);
  await expect.poll(gmailHasFocus).toBe(true);
  await expect.poll(() => selectedTabId(userDataDir)).toBe("gmail");

  await app.close();

  const again = await launchApp();
  const shellAgain = await findPage(again, "meru-app:");

  const restored = shellAgain.getByRole("tablist", { name: "Tabs" });

  await expect(restored.getByRole("tab")).toHaveCount(3);
  await expect(
    restored.getByRole("tab", { name: CALENDAR_TITLE, selected: false })
  ).toHaveCount(2);
  expect(await selectedTabId(userDataDir)).toBe("gmail");
});
