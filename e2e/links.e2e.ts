import { realpathSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication, Page } from "@playwright/test";

import {
  SHELL_URL,
  chooseContextMenuItem,
  clickMenuItem,
  expect,
  findPage,
  openContextMenu,
  readMenuItem,
  readOpenedExternally,
  readState,
  readViews,
  shownViews,
  stubSystemBrowser,
  test,
  writeSettings,
  writeState,
} from "./lib/app.ts";
import { findTitlebar, readOwnWindows } from "./lib/own-window.ts";
import {
  CALENDAR_TITLE,
  DOWNLOAD_IN_TAB_LINK,
  DRIVE_TITLE,
  ELSEWHERE_URL,
  FIND_WORD,
  NEXT_WEEK_PATH,
  STAND_IN_TITLE,
} from "./lib/stand-in.ts";

interface Captured {
  asked: { message: string; detail: string; trustLabel: string }[];
  answer: { choice: "open" | "copy" | "cancel"; trust: boolean };
}

/**
 * Has the suite's link prompt answer every question from now on this way,
 * once main has made it.
 */
const answerPrompts = async (
  app: ElectronApplication,
  answer: Captured["answer"]
) => {
  await expect
    .poll(() =>
      app.evaluate((_electron, next) => {
        const captured = Reflect.get(globalThis, "meruTestLinkPrompts") as
          | Captured
          | undefined;

        if (captured) {
          captured.answer = next;
        }

        return captured !== undefined;
      }, answer)
    )
    .toBe(true);
};

const readAsked = (app: ElectronApplication) =>
  app.evaluate(
    () => (Reflect.get(globalThis, "meruTestLinkPrompts") as Captured).asked
  );

const readCopied = (app: ElectronApplication) =>
  app.evaluate(() => Reflect.get(globalThis, "meruTestClipboard") as string[]);

const readTrusted = async (userDataDir: string) => {
  const settings = JSON.parse(
    await readFile(path.join(userDataDir, "settings.json"), "utf-8")
  ) as { trustedSites?: unknown };

  return settings.trustedSites;
};

const clickAnotherSite = async (app: ElectronApplication, gmailUrl: string) => {
  const view = await findPage(app, gmailUrl);

  await view.getByRole("link", { name: "Another site" }).click();
};

test("asks before a page's link opens in the default browser, showing the link and its site, and opens it on Open Link", async ({
  app,
  standIn,
}) => {
  await stubSystemBrowser(app);
  await clickAnotherSite(app, standIn.url);

  await expect
    .poll(() => readOpenedExternally(app))
    .toStrictEqual([ELSEWHERE_URL]);
  expect(await readAsked(app)).toStrictEqual([
    {
      message: "Open this link in your default browser?",
      detail: ELSEWHERE_URL,
      openLabel: "Open Link",
      copyLabel: "Copy Link",
      cancelLabel: "Cancel",
      trustLabel: "Always open links to example.com without asking",
    },
  ]);
});

test("opens nothing on Cancel, and copies the link without opening it on Copy Link", async ({
  app,
  standIn,
}) => {
  await stubSystemBrowser(app);
  await answerPrompts(app, { choice: "cancel", trust: true });
  await clickAnotherSite(app, standIn.url);
  await expect.poll(() => readAsked(app)).toHaveLength(1);

  await answerPrompts(app, { choice: "copy", trust: false });
  await clickAnotherSite(app, standIn.url);

  await expect.poll(() => readCopied(app)).toStrictEqual([ELSEWHERE_URL]);
  expect(await readOpenedExternally(app)).toStrictEqual([]);
});

test("trusts the site when ticked, keeping it in settings.json, and opens its next link without asking", async ({
  app,
  standIn,
  userDataDir,
}) => {
  await stubSystemBrowser(app);
  await answerPrompts(app, { choice: "open", trust: true });
  await clickAnotherSite(app, standIn.url);

  await expect
    .poll(() => readTrusted(userDataDir))
    .toStrictEqual(["https://example.com"]);

  await clickAnotherSite(app, standIn.url);

  await expect
    .poll(() => readOpenedExternally(app))
    .toStrictEqual([ELSEWHERE_URL, ELSEWHERE_URL]);
  expect(await readAsked(app)).toHaveLength(1);
});

test("opens without asking for a site trusted in settings.json, and for every site with asking off", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeSettings(userDataDir, { trustedSites: ["https://example.com"] });

  const trusting = await launchApp();

  await stubSystemBrowser(trusting);
  await clickAnotherSite(trusting, standIn.url);
  await expect
    .poll(() => readOpenedExternally(trusting))
    .toStrictEqual([ELSEWHERE_URL]);
  expect(await readAsked(trusting)).toStrictEqual([]);
  await trusting.close();

  await writeSettings(userDataDir, { confirmLinks: false });

  const unasking = await launchApp();

  await stubSystemBrowser(unasking);
  await clickAnotherSite(unasking, standIn.url);
  await expect
    .poll(() => readOpenedExternally(unasking))
    .toStrictEqual([ELSEWHERE_URL]);
  expect(await readAsked(unasking)).toStrictEqual([]);
});

interface CapturedDefaultBrowser {
  isMeru: boolean;
  answer: "settings" | "copy" | "cancel";
  asked: { message: string; detail: string; buttons: { label: string }[] }[];
  settingsOpened: number;
}

/**
 * Makes the suite's system say Meru is its default browser, answering its
 * alert so, once main has made its stand-in.
 */
const makeMeruDefault = async (
  app: ElectronApplication,
  answer: CapturedDefaultBrowser["answer"]
) => {
  await expect
    .poll(() =>
      app.evaluate((_electron, next) => {
        const captured = Reflect.get(globalThis, "meruTestDefaultBrowser") as
          | CapturedDefaultBrowser
          | undefined;

        if (captured) {
          captured.isMeru = true;
          captured.answer = next;
        }

        return captured !== undefined;
      }, answer)
    )
    .toBe(true);
};

const readDefaultBrowser = (app: ElectronApplication) =>
  app.evaluate(
    () =>
      Reflect.get(
        globalThis,
        "meruTestDefaultBrowser"
      ) as CapturedDefaultBrowser
  );

// Only macOS has a settings pane to offer, so elsewhere the alert's last
// button, OK, is the answer.
const isMac = process.platform === "darwin";

test("while Meru is the default browser a page's link shows the alert in place of asking, opens nothing, and on macOS opens the system's settings from it", async ({
  app,
  standIn,
}) => {
  await stubSystemBrowser(app);
  await makeMeruDefault(app, isMac ? "settings" : "cancel");
  await clickAnotherSite(app, standIn.url);

  await expect
    .poll(async () => {
      const { asked, settingsOpened } = await readDefaultBrowser(app);

      return [asked.length, settingsOpened];
    })
    .toStrictEqual([1, isMac ? 1 : 0]);

  const { asked } = await readDefaultBrowser(app);

  expect(asked[0]?.message).toBe("Meru is your default browser");
  expect(asked[0]?.buttons.map(({ label }) => label)).toStrictEqual(
    isMac
      ? ["Open System Settings", "Copy Link", "Cancel"]
      : ["Copy Link", "OK"]
  );
  expect(await readAsked(app)).toStrictEqual([]);
  expect(await readOpenedExternally(app)).toStrictEqual([]);
  expect(await readCopied(app)).toStrictEqual([]);
});

test("while Meru is the default browser a tab's Open in Default Browser shows the alert too, and copies the link from it", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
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
            url: standIn.calendarUrl,
            title: CALENDAR_TITLE,
          },
        ],
        selectedTabId: "c",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const shell = await findPage(app, SHELL_URL);

  await findPage(app, standIn.calendarUrl);
  await stubSystemBrowser(app);
  await makeMeruDefault(app, "copy");
  await openContextMenu(app, () =>
    shell
      .getByRole("tablist", { name: "Tabs" })
      .getByRole("tab", { name: CALENDAR_TITLE, exact: true })
      .click({ button: "right" })
  );
  await chooseContextMenuItem(app, "Open in Default Browser");

  await expect.poll(() => readCopied(app)).toStrictEqual([standIn.calendarUrl]);

  const { asked } = await readDefaultBrowser(app);

  expect(asked).toHaveLength(1);
  expect(await readOpenedExternally(app)).toStrictEqual([]);
});

/**
 * Each window a page asked for, as main's log has it: how Chromium said it
 * was asked, and whether it named window features.
 */
const readAsks = async (userDataDir: string) => {
  const log = await readFile(
    path.join(userDataDir, "logs", "main.log"),
    "utf-8"
  ).catch(() => "");

  return [
    ...log.matchAll(
      /window-open-asked disposition=(?<disposition>\S+) features=(?<features>\S+)/gu
    ),
  ].map(
    ({ groups }) => `${groups?.disposition ?? ""} ${groups?.features ?? ""}`
  );
};

// Fact 1 of link routing, read on each platform's CI: what Chromium reports
// for each way a link is clicked, which `linkRequest` reads.
test("Chromium reports a plain click as foreground-tab, Shift as new-window, Cmd or Ctrl and a middle click as background-tab, all without features, and a script's pop-up as new-window with them", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  // A second tab, so the sidebar shows Gmail's from the start.
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          { id: "d", app: "drive", url: standIn.driveUrl, title: "" },
        ],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const shell = await findPage(app, SHELL_URL);
  const gmail = await findPage(app, standIn.url);
  const calendarLink = gmail.getByRole("link", { name: "Open Calendar" });
  const gmailTab = shell
    .getByRole("tablist", { name: "Tabs" })
    .getByRole("tab", { name: STAND_IN_TITLE, exact: true });
  const clicks = [
    () => calendarLink.click({ button: "middle" }),
    () => calendarLink.click({ modifiers: ["ControlOrMeta"] }),
    () => calendarLink.click({ modifiers: ["Shift"] }),
    () => gmail.getByRole("button", { name: "Pop out compose" }).click(),
    () => calendarLink.click(),
  ];

  for (const [index, click] of clicks.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- one click after another, each on Gmail shown
    await gmailTab.click();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await click();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect.poll(() => readAsks(userDataDir)).toHaveLength(index + 1);
  }

  const asks = await readAsks(userDataDir);

  test.info().annotations.push({
    type: "window-open dispositions",
    description: `${process.platform}: ${asks.join(", ")}`,
  });
  console.log(
    `window-open dispositions on ${process.platform}: ${asks.join(", ")}`
  );
  expect(asks).toStrictEqual([
    "background-tab none",
    "background-tab none",
    "new-window none",
    "new-window some",
    "foreground-tab none",
  ]);
});

interface StoredTab {
  id: string;
  app: string;
  opensLinks?: boolean;
}

/**
 * Each tab of the first profile, its app and whether it opens links, then
 * which one is selected.
 */
const readTabs = async (userDataDir: string) => {
  const {
    profiles: [profile],
  } = await readState<{
    profiles: { tabs: StoredTab[]; selectedTabId: string }[];
  }>(userDataDir);

  return [
    profile?.tabs.map(
      ({ id, app, opensLinks }) => `${id} ${app}${opensLinks ? " links" : ""}`
    ),
    profile?.selectedTabId,
  ] as const;
};

/** Adds a link to `url` to the page, opening in a new tab as Gmail's do. */
const addLink = (page: Page, url: string, name: string) =>
  page.evaluate(
    ([href, text]) => {
      const link = document.createElement("a");

      link.href = href;
      link.target = "_blank";
      link.textContent = text;
      document.body.append(link);
    },
    [url, name] as const
  );

const tabList = (shell: Page) => shell.getByRole("tablist", { name: "Tabs" });

const inboxOpen = async (app: ElectronApplication) => {
  const { checked } = await readMenuItem(app, "inbox.toggle");

  return checked;
};

const tabsOf = async (userDataDir: string) => {
  const [tabs] = await readTabs(userDataDir);

  return tabs;
};

const ownWindowCount = async (app: ElectronApplication) => {
  const windows = await readOwnWindows(app);

  return windows.length;
};

/** The page of each view in the main window, shown or not. */
const viewUrls = async (app: ElectronApplication) => {
  const { views } = await readViews(app);

  return views.map(({ url }) => url);
};

test("a link to Calendar loads in its marked tab and selects it, closing the unified inbox, while Shift opens a window and Cmd or Ctrl a tab behind; marking another tab moves the mark", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const week = `${standIn.calendarUrl}${NEXT_WEEK_PATH.slice(1)}`;

  // A second profile, so the unified inbox can open.
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          { id: "c1", app: "calendar", url: week, title: "" },
          { id: "c2", app: "calendar", url: week, title: "" },
        ],
        selectedTabId: "gmail",
      },
      { id: "w", name: "Work" },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const shell = await findPage(app, SHELL_URL);
  const gmail = await findPage(app, standIn.url);
  const calendarLink = gmail.getByRole("link", { name: "Open Calendar" });
  const gmailTab = tabList(shell).getByRole("tab", {
    name: STAND_IN_TITLE,
    exact: true,
  });
  const markTab = async (index: number) => {
    await openContextMenu(app, () =>
      tabList(shell).getByRole("tab").nth(index).click({ button: "right" })
    );
    await chooseContextMenuItem(app, "Open Calendar Links Here");
  };

  await markTab(1);
  await expect
    .poll(() => readTabs(userDataDir))
    .toStrictEqual([
      ["gmail gmail", "c1 calendar links", "c2 calendar"],
      "gmail",
    ]);

  await clickMenuItem(app, "inbox.toggle");
  await expect.poll(() => inboxOpen(app)).toBe(true);
  await calendarLink.click();

  await expect
    .poll(() => shownViews(app))
    .toStrictEqual([{ url: standIn.calendarUrl, partition: "persist:p" }]);
  await expect
    .poll(() => readTabs(userDataDir))
    .toStrictEqual([["gmail gmail", "c1 calendar links", "c2 calendar"], "c1"]);
  expect(await inboxOpen(app)).toBe(false);

  await gmailTab.click();
  await calendarLink.click({ modifiers: ["Shift"] });
  await expect.poll(() => ownWindowCount(app)).toBe(1);
  await findTitlebar(app);

  await gmailTab.click();
  await calendarLink.click({ modifiers: ["ControlOrMeta"] });
  await expect
    .poll(async () => {
      const tabs = await tabsOf(userDataDir);

      return tabs?.length;
    })
    .toBe(5);

  const [ids, selected] = await readTabs(userDataDir);

  expect(ids?.slice(0, 3)).toStrictEqual([
    "gmail gmail",
    "c1 calendar links",
    "c2 calendar",
  ]);
  expect(ids?.at(-1)).toMatch(/ calendar$/u);
  expect(selected).toBe("gmail");

  // No dialog asks: the menu's tick alone moves the mark.
  await markTab(2);
  await expect
    .poll(async () => {
      const tabs = await tabsOf(userDataDir);

      return tabs?.slice(0, 3);
    })
    .toStrictEqual(["gmail gmail", "c1 calendar", "c2 calendar links"]);
});

test("a sleeping links tab wakes with the link, and a page there that would keep itself from unloading still lets the next link load", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const week = `${standIn.calendarUrl}${NEXT_WEEK_PATH.slice(1)}`;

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
            url: week,
            title: CALENDAR_TITLE,
            pinned: true,
            openAtLaunch: false,
            opensLinks: true,
          },
        ],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const shell = await findPage(app, SHELL_URL);
  const gmail = await findPage(app, standIn.url);

  expect(await viewUrls(app)).toStrictEqual([standIn.url]);

  await gmail.getByRole("link", { name: "Open Calendar" }).click();
  await expect
    .poll(() => shownViews(app))
    .toStrictEqual([{ url: standIn.calendarUrl, partition: "persist:p" }]);

  const calendar = await findPage(app, standIn.calendarUrl);

  // Chromium asks a page's beforeunload only once a person has used it.
  await calendar.getByText(FIND_WORD).first().click();
  await calendar.evaluate(() => {
    window.addEventListener("beforeunload", (event) => {
      event.preventDefault();
    });
  });
  await tabList(shell)
    .getByRole("tab", { name: STAND_IN_TITLE, exact: true })
    .click();
  await addLink(gmail, week, "Next week in Calendar");
  await gmail.getByRole("link", { name: "Next week in Calendar" }).click();

  await expect
    .poll(() => shownViews(app))
    .toStrictEqual([{ url: week, partition: "persist:p" }]);
});

test("a link that only downloads leaves the links tab on its page", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await mkdir(path.join(realpathSync.native(userDataDir), "Downloads"), {
    recursive: true,
  });
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          {
            id: "d",
            app: "drive",
            url: standIn.driveUrl,
            title: DRIVE_TITLE,
            opensLinks: true,
          },
        ],
        // Drive's page loads at launch, selected.
        selectedTabId: "d",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const shell = await findPage(app, SHELL_URL);

  await findPage(app, standIn.driveUrl);
  await tabList(shell)
    .getByRole("tab", { name: STAND_IN_TITLE, exact: true })
    .click();

  const gmail = await findPage(app, standIn.url);

  await gmail.goto(standIn.downloadsUrl);
  await gmail.getByRole("link", { name: DOWNLOAD_IN_TAB_LINK }).click();

  await expect
    .poll(async () => {
      const { downloads } = await readState<{ downloads?: unknown[] }>(
        userDataDir
      );

      return downloads?.length;
    })
    .toBe(1);
  const urls = await viewUrls(app);

  expect(urls.toSorted()).toStrictEqual(
    [standIn.downloadsUrl, standIn.driveUrl].toSorted()
  );
  expect(await readTabs(userDataDir)).toStrictEqual([
    ["gmail gmail", "d drive links"],
    "d",
  ]);
});
