import { readFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication, Page } from "@playwright/test";

import {
  clickMenuItem,
  expect,
  findPage,
  test,
  writeState,
} from "./lib/app.ts";
import { readOwnWindows } from "./lib/own-window.ts";
import type { StandIn } from "./lib/stand-in.ts";
import {
  GMAIL_LANDING_PATH,
  LANDING_FRAME_PATH,
  SERVICE_LOGIN_PATH,
  SIGNED_OUT_PATH,
} from "./lib/stand-in.ts";

/**
 * Gmail's tab, with `gmail` added to it, and Calendar's, with `selected` the
 * selected one.
 */
const seed = (
  userDataDir: string,
  standIn: StandIn,
  selected: "gmail" | "c" = "gmail",
  gmail: object = {}
) =>
  writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "", ...gmail },
          { id: "c", app: "calendar", url: standIn.calendarUrl, title: "" },
        ],
        selectedTabId: selected,
      },
    ],
    selectedProfileId: "p",
  });

/**
 * Sends the page to `to` itself, as a page's script does, once the
 * evaluation has returned, so the navigation leaves it nothing to answer.
 */
const go = (page: Page, to: string) =>
  page.evaluate((url) => {
    setTimeout(() => {
      location.href = url;
    }, 0);
  }, to);

/** The page in the one own window, or none. */
const ownWindowPage = async (app: ElectronApplication) => {
  const [window] = await readOwnWindows(app);

  return window?.views.find((view) => view.name === "")?.url;
};

const signInOrigin = (standIn: StandIn) => new URL(standIn.signInUrl).origin;

const landingOrigin = (standIn: StandIn) => new URL(standIn.landingUrl).origin;

const readLog = (userDataDir: string) =>
  readFile(path.join(userDataDir, "logs", "main.log"), "utf-8").catch(() => "");

const gmailSignIn = (standIn: StandIn) =>
  `${signInOrigin(standIn)}${SERVICE_LOGIN_PATH}?service=mail`;

test("Gmail's tab redirected to Google's landing page goes to Gmail's sign-in instead, never loading the landing page", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn);

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);

  await go(gmail, SIGNED_OUT_PATH);

  await expect.poll(() => gmail.url()).toBe(gmailSignIn(standIn));
  expect(standIn.landingRequests()).toStrictEqual([]);
});

test("another app's tab redirected to Google's landing page goes to sign-in that comes back to the app's home", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn, "c");

  const app = await launchApp();
  const calendar = await findPage(app, standIn.calendarUrl);

  await go(calendar, SIGNED_OUT_PATH);

  await expect
    .poll(() => calendar.url())
    .toBe(
      `${signInOrigin(standIn)}${SERVICE_LOGIN_PATH}?continue=${encodeURIComponent(standIn.calendarUrl)}`
    );
  expect(standIn.landingRequests()).toStrictEqual([]);
});

test("Gmail's tab in its own window, redirected to Google's landing page, goes to Gmail's sign-in there", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  // Unpinned, as a pinned tab cannot move.
  await seed(userDataDir, standIn, "gmail", { pinned: false });

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);

  await clickMenuItem(app, "tab.moveToNewWindow");
  await expect.poll(() => ownWindowPage(app)).toBe(gmail.url());

  await go(gmail, SIGNED_OUT_PATH);

  await expect.poll(() => ownWindowPage(app)).toBe(gmailSignIn(standIn));
});

test("a frame of Gmail's page redirected to Google's landing page shows it, the tab staying where it is", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn);

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);
  const framed = `${standIn.url}${LANDING_FRAME_PATH.slice(1)}`;

  await go(gmail, LANDING_FRAME_PATH);

  await expect
    .poll(() => gmail.frames().map((frame) => frame.url()))
    .toContain(`${landingOrigin(standIn)}${GMAIL_LANDING_PATH}`);
  expect(standIn.landingRequests()).toStrictEqual([GMAIL_LANDING_PATH]);
  expect(gmail.url()).toBe(framed);
});

test("Gmail's page going to Google's landing page itself gets there", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn);

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);
  const landing = `${landingOrigin(standIn)}${GMAIL_LANDING_PATH}`;

  await go(gmail, landing);

  await expect.poll(() => gmail.url()).toBe(landing);
  expect(standIn.landingRequests()).toStrictEqual([GMAIL_LANDING_PATH]);
});

test("Gmail's tab whose sign-in sends it back to the landing page reaches the landing page after three tries", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn);
  standIn.loopSignIn();

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);
  const landing = `${landingOrigin(standIn)}${GMAIL_LANDING_PATH}`;

  await go(gmail, SIGNED_OUT_PATH);

  await expect.poll(() => gmail.url()).toBe(landing);
  expect(standIn.landingRequests()).toStrictEqual([GMAIL_LANDING_PATH]);
  // Each of the three guarded rounds went to sign-in, which sent it back.
  expect(standIn.signInLoops()).toBe(3);
});

test("a tab whose own load at launch is redirected to Google's landing page goes to sign-in, logging no failed load", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  // Calendar restores its page, so its launch load is the signed-out one.
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          {
            id: "c",
            app: "calendar",
            url: `${standIn.calendarUrl}${SIGNED_OUT_PATH.slice(1)}`,
            title: "",
          },
        ],
        selectedTabId: "c",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const signIn = `${signInOrigin(standIn)}${SERVICE_LOGIN_PATH}?continue=${encodeURIComponent(standIn.calendarUrl)}`;
  const calendar = await findPage(app, signIn);

  expect(calendar.url()).toBe(signIn);
  await expect.poll(() => readLog(userDataDir)).toContain("sign-in-redirect ");
  expect(standIn.landingRequests()).toStrictEqual([]);
  expect(await readLog(userDataDir)).not.toContain("tab-load-rejected");
});
