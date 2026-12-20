/*
 * Meru's inbox refresh against a stand-in for Gmail's list containers, in a
 * real account view running the Gmail preload. Gmail keeps a hidden container
 * with its own Refresh control for every list it has drawn, and pressing a
 * hidden one leaves its "Loading..." banner stuck, so these check which
 * control a refresh reaches, and that the inbox is pressed once the user is
 * back on it.
 */
import { expect, type Page, test } from "@playwright/test";
import { type MeruApp, useApp } from "./lib/app";
import { GMAIL_LISTS_INBOX_DRAW_DELAY } from "./lib/server";

const meru = useApp();

const MESSAGE_ID = "FMfcgzQhVWzcNswCzNbqBmBjxGmZBbbV";

type Press = { list: string; shown: boolean; hash: string };

async function openGmailLists(hash: string) {
  const { signInUrl, gmailListsUrl } = meru.gmailStandIn;

  await expect.poll(() => meru.app.windows().some((page) => page.url() === signInUrl)).toBe(true);

  const url = `${gmailListsUrl}${hash}`;

  await meru.app.evaluate(
    async ({ webContents }, { from, to }) => {
      await webContents
        .getAllWebContents()
        .find((contents) => contents.getURL() === from)
        ?.loadURL(to);
    },
    { from: signInUrl, to: url },
  );

  const accountView = meru.app.windows().find((page) => page.url() === url);

  if (!accountView) {
    throw new Error("The account view never loaded the stand-in lists");
  }

  return accountView;
}

function refreshInbox(meru: MeruApp) {
  return meru.app.evaluate(({ webContents }, gmailListsUrl) => {
    webContents
      .getAllWebContents()
      .find((contents) => contents.getURL().startsWith(gmailListsUrl))
      ?.send("gmail.refreshInbox");
  }, meru.gmailStandIn.gmailListsUrl);
}

function readPresses(accountView: Page) {
  return accountView.evaluate(() => (window as unknown as { presses: Press[] }).presses);
}

async function goToInbox(accountView: Page) {
  await accountView.evaluate(() => {
    window.location.hash = "#inbox";
  });
}

test("a refresh on another list presses that list's own control, and the inbox's once back on it", async () => {
  const accountView = await openGmailLists("#starred");

  await refreshInbox(meru);
  await refreshInbox(meru);

  await expect
    .poll(() => readPresses(accountView))
    .toEqual([
      { list: "starred", shown: true, hash: "#starred" },
      { list: "starred", shown: true, hash: "#starred" },
    ]);

  await goToInbox(accountView);

  await expect
    .poll(() => readPresses(accountView))
    .toEqual([
      { list: "starred", shown: true, hash: "#starred" },
      { list: "starred", shown: true, hash: "#starred" },
      { list: "inbox", shown: true, hash: "#inbox" },
    ]);

  // Two refreshes owed one press, and nothing presses again once it is paid.
  await accountView.waitForTimeout(GMAIL_LISTS_INBOX_DRAW_DELAY * 3);

  expect(await readPresses(accountView)).toHaveLength(3);
});

test("a refresh in a thread presses nothing and stays in the thread, and the inbox is pressed on return", async () => {
  const threadHash = `#inbox/${MESSAGE_ID}`;

  const accountView = await openGmailLists(threadHash);

  await refreshInbox(meru);

  await accountView.waitForTimeout(GMAIL_LISTS_INBOX_DRAW_DELAY * 3);

  expect(await readPresses(accountView)).toEqual([]);

  expect(await accountView.evaluate(() => window.location.hash)).toBe(threadHash);

  await goToInbox(accountView);

  await expect
    .poll(() => readPresses(accountView))
    .toEqual([{ list: "inbox", shown: true, hash: "#inbox" }]);
});
