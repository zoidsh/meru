import type { ElectronApplication, Page } from "@playwright/test";

import {
  chooseContextMenuItem,
  clickMenuItem,
  expect,
  findOverlayDocument,
  findPage,
  openContextMenu,
  readMenuItem,
  readState,
  readViews,
  test,
  writeSettings,
  writeState,
} from "./lib/app.ts";
import { KEYS, pressInPage } from "./lib/keys.ts";
import { openSection, openSettings, switchNamed } from "./lib/settings.ts";
import {
  CALENDAR_TITLE,
  DRIVE_TITLE,
  GMAIL_LINK_HASH,
  NEXT_WEEK_PATH,
  STAND_IN_TITLE,
} from "./lib/stand-in.ts";
import type { StandIn } from "./lib/stand-in.ts";

interface SavedState {
  profiles: {
    id: string;
    tabs: { id: string; app: string; url: string; title?: string }[];
    selectedTabId: string;
  }[];
}

/** The first profile, as state.json holds it. */
const readProfile = async (userDataDir: string) => {
  const {
    profiles: [profile],
  } = await readState<SavedState>(userDataDir);

  if (!profile) {
    throw new Error("state.json holds no profile");
  }

  return profile;
};

const tabs = (shell: Page) =>
  shell.getByRole("tablist", { name: "Tabs" }).getByRole("tab");

const tab = (shell: Page, title: string) =>
  shell.getByRole("tablist", { name: "Tabs" }).getByRole("tab", {
    name: title,
    exact: true,
  });

/** Each content view's page, its session's partition and whether it shows. */
const readTabViews = async (app: ElectronApplication) => {
  const { views } = await readViews(app);

  return views.map(({ url, partition, visible }) => ({
    url,
    partition,
    visible,
  }));
};

const openFrom = async (page: Page, link: string) => {
  await page.getByRole("link", { name: link }).click();
};

test("a link opens a tab of its app in the same session, selected; a link to Gmail selects Gmail's; tabs select, and close but not Gmail's", async ({
  app,
  shell,
  standIn,
  userDataDir,
}) => {
  const gmail = await findPage(app, standIn.url);

  await openFrom(gmail, "Open Calendar");

  await expect(tabs(shell)).toHaveText([STAND_IN_TITLE, CALENDAR_TITLE]);
  await expect(tab(shell, CALENDAR_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );

  const profile = await readProfile(userDataDir);
  const partition = `persist:${profile.id}`;

  await expect
    .poll(() => readTabViews(app))
    .toStrictEqual([
      { url: standIn.url, partition, visible: false },
      { url: standIn.calendarUrl, partition, visible: true },
    ]);

  // A Google app's page names it "Google <app>"; the tab names it as the
  // rest of Meru does, while state.json keeps the page's own title.
  const calendar = await findPage(app, standIn.calendarUrl);

  await calendar.evaluate(() => {
    document.title = "Google Calendar - Stand-in";
  });
  await expect(tab(shell, "Calendar - Stand-in")).toBeVisible();
  await expect
    .poll(async () => {
      const { tabs: saved } = await readProfile(userDataDir);

      return saved[1]?.title;
    })
    .toBe("Google Calendar - Stand-in");
  await calendar.evaluate((title) => {
    document.title = title;
  }, CALENDAR_TITLE);
  await expect(tab(shell, CALENDAR_TITLE)).toBeVisible();

  await openFrom(calendar, "Open Gmail");

  await expect(tabs(shell)).toHaveCount(2);
  await expect(tab(shell, STAND_IN_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect
    .poll(() => readTabViews(app))
    .toStrictEqual([
      {
        url: `${standIn.url}${GMAIL_LINK_HASH}`,
        partition,
        visible: true,
      },
      { url: standIn.calendarUrl, partition, visible: false },
    ]);

  // The close buttons are for the pointer, hidden from assistive technology
  // since a tablist holds tabs alone; keys close too. A pinned tab has none.
  await expect(
    shell.getByRole("button", { name: `Close ${CALENDAR_TITLE}` })
  ).toHaveCount(0);
  await expect(
    shell.getByRole("button", {
      name: `Close ${STAND_IN_TITLE}`,
      includeHidden: true,
    })
  ).toHaveCount(0);
  await expect(
    shell.getByRole("button", {
      name: `Close ${CALENDAR_TITLE}`,
      includeHidden: true,
    })
  ).toHaveCount(1);
  await tab(shell, STAND_IN_TITLE).press("Delete");
  await expect(tabs(shell)).toHaveCount(2);

  // A second Calendar tab widens the sidebar; closing it narrows it again,
  // and focus stays in the list, on the tab before it.
  await openFrom(gmail, "Open Calendar");
  await expect(tabs(shell)).toHaveText([
    STAND_IN_TITLE,
    CALENDAR_TITLE,
    CALENDAR_TITLE,
  ]);
  await expect(
    shell.getByRole("button", { name: "Collapse sidebar" })
  ).toBeAttached();
  await tabs(shell).nth(2).press("Delete");
  await expect(tabs(shell)).toHaveText([STAND_IN_TITLE, CALENDAR_TITLE]);
  await expect(
    shell.getByRole("button", { name: "Expand sidebar" })
  ).toBeAttached();
  await expect(tab(shell, CALENDAR_TITLE)).toBeFocused();

  await tab(shell, CALENDAR_TITLE).press("Delete");

  // One tab left hides the sidebar, and its list with it.
  await expect(tabs(shell)).toHaveCount(0);
  await expect.poll(() => readTabViews(app)).toHaveLength(1);
  const { tabs: left } = await readProfile(userDataDir);

  expect(left).toHaveLength(1);
});

test("a relaunch restores the tabs, each where it was, a links tab and another tab of its app too, and the selection, and loads the selected tab and Gmail, which opens at launch, alone", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const first = await launchApp();
  const gmail = await findPage(first, standIn.url);
  const firstShell = await findPage(first, "meru-app:");
  const nextWeek = new URL(NEXT_WEEK_PATH, standIn.calendarUrl).href;

  await openFrom(gmail, "Open Calendar");
  await openFrom(await findPage(first, standIn.calendarUrl), "Next week");
  await findPage(first, nextWeek);
  await openContextMenu(first, () =>
    tab(firstShell, CALENDAR_TITLE).click({ button: "right" })
  );
  await chooseContextMenuItem(first, "Open Calendar Links Here");
  await tab(firstShell, STAND_IN_TITLE).click();
  await openFrom(gmail, "Open Drive");
  await tab(firstShell, STAND_IN_TITLE).click();
  // A tab behind, past the links tab, at Calendar's first page.
  await gmail
    .getByRole("link", { name: "Open Calendar" })
    .click({ modifiers: ["ControlOrMeta"] });
  await expect(tabs(firstShell)).toHaveText([
    STAND_IN_TITLE,
    CALENDAR_TITLE,
    DRIVE_TITLE,
    CALENDAR_TITLE,
  ]);
  await tabs(firstShell).nth(1).click();
  // Where each tab's page is, written within a second of its load, and the
  // selection, which the click writes after it reaches main.
  await expect
    .poll(() =>
      readProfile(userDataDir).then((saved) => [
        saved.tabs.map((each) => each.url),
        saved.tabs.find((each) => each.id === saved.selectedTabId)?.url,
      ])
    )
    .toStrictEqual([
      [standIn.url, nextWeek, standIn.driveUrl, standIn.calendarUrl],
      nextWeek,
    ]);
  await first.close();

  const before = standIn.requests();
  const second = await launchApp();
  const shell = await findPage(second, "meru-app:");

  await expect(tabs(shell)).toHaveText([
    STAND_IN_TITLE,
    CALENDAR_TITLE,
    DRIVE_TITLE,
    CALENDAR_TITLE,
  ]);
  await expect(tabs(shell).nth(1)).toHaveAttribute("aria-selected", "true");
  await expect
    .poll(() => standIn.requests())
    .toStrictEqual({
      gmail: before.gmail + 1,
      calendar: before.calendar + 1,
      drive: before.drive,
    });

  const profile = await readProfile(userDataDir);
  const partition = `persist:${profile.id}`;

  await expect
    .poll(() => readTabViews(second))
    .toStrictEqual([
      { url: standIn.url, partition, visible: false },
      { url: nextWeek, partition, visible: true },
    ]);

  // The other Calendar tab wakes at its own page, not through the links tab.
  await tabs(shell).nth(3).click();
  await expect
    .poll(() => readTabViews(second))
    .toStrictEqual([
      { url: standIn.url, partition, visible: false },
      { url: nextWeek, partition, visible: false },
      { url: standIn.calendarUrl, partition, visible: true },
    ]);
});

test("the strip scrolls to keep the selected tab in view, and its arrow keys go up and down", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const titles = Array.from({ length: 30 }, (_, index) => `Week ${index + 1}`);

  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          {
            id: "gmail",
            app: "gmail",
            url: standIn.url,
            title: "",
            pinned: true,
            openAtLaunch: false,
          },
          ...titles.map((title, index) => ({
            id: `c${index}`,
            app: "calendar",
            url: standIn.calendarUrl,
            title,
          })),
        ],
        selectedTabId: "c29",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  // By its selection, not its name: the selected tab loads, and takes the
  // page's title once it has.
  const last = shell
    .getByRole("tablist", { name: "Tabs" })
    .getByRole("tab", { selected: true });

  await expect(last).toHaveAccessibleName(
    new RegExp(`^(?:Week 30|${CALENDAR_TITLE})$`, "u")
  );
  await expect(last).toBeInViewport();
  await expect(tab(shell, "Week 1")).not.toBeInViewport();
  await expect(shell.getByRole("tablist", { name: "Tabs" })).toHaveAttribute(
    "aria-orientation",
    "vertical"
  );

  await last.focus();
  await last.press("ArrowUp");
  await expect(tab(shell, "Week 29")).toBeFocused();
  await tab(shell, "Week 29").press("Home");
  // Never loaded, so named for its app.
  const gmail = tab(shell, "Gmail");

  await expect(gmail).toBeFocused();
  await gmail.press("Enter");

  await expect(gmail).toHaveAttribute("aria-selected", "true");
  await expect(gmail).toBeInViewport();
});

/** Gmail, selected, and a Calendar tab, so the sidebar shows. */
const seedTwoTabs = (
  userDataDir: string,
  gmailUrl: string,
  calendarUrl: string
) =>
  writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: gmailUrl, title: "" },
          { id: "c", app: "calendar", url: calendarUrl, title: CALENDAR_TITLE },
        ],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "p",
  });

test("a tab that cannot load at launch says so in the shell, and loads by itself once its server answers", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await standIn.refuse();
  await seedTwoTabs(userDataDir, standIn.url, standIn.calendarUrl);

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const problem = shell.getByRole("heading", { name: "Gmail couldn’t load" });

  await expect(problem).toBeVisible();
  await expect(shell.getByText("ERR_CONNECTION_REFUSED")).toBeVisible();

  await standIn.answer();

  await expect(problem).toBeHidden({ timeout: 15_000 });
  await findPage(app, standIn.url);
  await expect(tabs(shell)).toHaveText([STAND_IN_TITLE, CALENDAR_TITLE]);
});

test("a tab whose renderer is killed says it stopped working, and reloads on the control", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await seedTwoTabs(userDataDir, standIn.url, standIn.calendarUrl);

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");

  await findPage(app, standIn.url);
  await expect(tabs(shell)).toHaveText([STAND_IN_TITLE, CALENDAR_TITLE]);

  await app.evaluate(({ webContents }, url) => {
    webContents
      .getAllWebContents()
      .find((contents) => contents.getURL() === url)
      ?.forcefullyCrashRenderer();
  }, standIn.url);

  await expect(
    shell.getByRole("heading", { name: "Gmail stopped working" })
  ).toBeVisible();
  expect(standIn.requests().gmail).toBe(1);

  // The panel's, not the titlebar's.
  await shell
    .getByRole("main", { name: "Content" })
    .getByRole("button", { name: "Reload" })
    .click();

  await expect(
    shell.getByRole("heading", { name: "Gmail stopped working" })
  ).toBeHidden();
  await expect.poll(() => standIn.requests().gmail).toBe(2);
});

const pinned = (openAtLaunch: boolean) => ({ pinned: true, openAtLaunch });

test("the selected profile's Open at Launch tabs load at launch and then another awake profile's, a pinned tab with it off only once selected, and a relaunch keeps the switch", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const requests = () => standIn.requests();

  await writeState(userDataDir, {
    profiles: [
      {
        id: "a",
        name: "Default",
        tabs: [
          {
            id: "gmail",
            app: "gmail",
            url: standIn.url,
            title: "",
            ...pinned(false),
          },
          {
            id: "c",
            app: "calendar",
            url: standIn.calendarUrl,
            title: "",
            ...pinned(true),
          },
          { id: "d", app: "drive", url: standIn.driveUrl, title: "" },
        ],
        selectedTabId: "d",
      },
      {
        id: "b",
        name: "Work",
        // From before pinning, so read as pinned and opening at launch.
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          {
            id: "c",
            app: "calendar",
            url: standIn.calendarUrl,
            title: "",
            ...pinned(true),
          },
          // Holding Calendar's mark, which takes links, never a tab's own load.
          {
            id: "m",
            app: "calendar",
            url: new URL(NEXT_WEEK_PATH, standIn.calendarUrl).href,
            title: "",
            opensLinks: true,
          },
        ],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "a",
  });

  const first = await launchApp();

  // Default's Calendar and Drive, then, once they loaded, Work's two.
  await findPage(first, standIn.driveUrl);
  await expect
    .poll(requests)
    .toStrictEqual({ gmail: 1, calendar: 2, drive: 1 });

  await clickMenuItem(first, "tab.previous");
  await expect
    .poll(() =>
      readMenuItem(first, "tab.openAtLaunch").then(({ checked }) => checked)
    )
    .toBe(true);
  await clickMenuItem(first, "tab.openAtLaunch");
  await expect
    .poll(() =>
      readMenuItem(first, "tab.openAtLaunch").then(({ checked }) => checked)
    )
    .toBe(false);
  await clickMenuItem(first, "tab.previous");
  await expect
    .poll(requests)
    .toStrictEqual({ gmail: 2, calendar: 2, drive: 1 });

  // Work's loaded already, so selecting it loads nothing.
  await clickMenuItem(first, "profile.next");
  await expect
    .poll(() => readState<{ selectedProfileId: string }>(userDataDir))
    .toMatchObject({ selectedProfileId: "b" });
  expect(requests()).toStrictEqual({ gmail: 2, calendar: 2, drive: 1 });
  await expect
    .poll(async () => {
      const { profiles, selectedProfileId } = await readState<{
        profiles: {
          tabs: { id: string; pinned?: boolean; openAtLaunch?: boolean }[];
          selectedTabId: string;
        }[];
        selectedProfileId: string;
      }>(userDataDir);

      return [
        selectedProfileId,
        profiles.map((profile) => [
          profile.tabs.map(({ id, pinned: isPinned, openAtLaunch }) => [
            id,
            isPinned,
            openAtLaunch,
          ]),
          profile.selectedTabId,
        ]),
      ];
    })
    .toStrictEqual([
      "b",
      [
        [
          [
            ["gmail", true, false],
            ["c", true, false],
            ["d", undefined, undefined],
          ],
          "gmail",
        ],
        [
          [
            ["gmail", true, true],
            ["c", true, true],
            ["m", undefined, undefined],
          ],
          "gmail",
        ],
      ],
    ]);
  await first.close();

  // Work's two load at launch, Default none: its Gmail once Default is
  // selected, and its Calendar, switched off, not at all.
  const second = await launchApp();

  await expect
    .poll(requests)
    .toStrictEqual({ gmail: 3, calendar: 3, drive: 1 });
  await clickMenuItem(second, "profile.next");
  await expect
    .poll(requests)
    .toStrictEqual({ gmail: 4, calendar: 3, drive: 1 });
  await expect
    .poll(() =>
      readTabViews(second).then((views) =>
        views.map(({ url, partition }) => [partition, url])
      )
    )
    .toStrictEqual([
      ["persist:b", standIn.url],
      ["persist:b", standIn.calendarUrl],
      ["persist:a", standIn.url],
    ]);
});

/** Two profiles, each with Gmail's tab alone, which opens at launch. */
const writeTwoGmailProfiles = (userDataDir: string, gmailUrl: string) =>
  writeState(userDataDir, {
    profiles: ["a", "b"].map((id) => ({
      id,
      name: id === "a" ? "Default" : "Work",
      tabs: [{ id: "gmail", app: "gmail", url: gmailUrl, title: "" }],
      selectedTabId: "gmail",
    })),
    selectedProfileId: "a",
  });

/** Each Gmail page's profile and whether it slows its timers while hidden. */
const gmailThrottling = (app: ElectronApplication, gmailUrl: string) =>
  app.evaluate(
    ({ webContents }, url) =>
      webContents
        .getAllWebContents()
        .filter((contents) => contents.getURL().startsWith(url))
        .map((contents) => [
          contents.session.storagePath?.split(/[/\\]/u).at(-1) ?? "",
          contents.getBackgroundThrottling(),
        ])
        .toSorted(([first], [second]) =>
          String(first).localeCompare(String(second))
        ),
    gmailUrl
  );

/**
 * Whether the profile's Gmail view shows and draws: a capture of it that is
 * neither empty nor one color, and an animation frame in its page within a
 * second. A view whose throttling was turned on while its window was hidden
 * came up blank when shown in v3 (v3-lessons.md, lesson 11).
 */
const gmailPaints = (
  app: ElectronApplication,
  gmailUrl: string,
  profileId: string
) =>
  app.evaluate(
    async ({ BrowserWindow }, { url, profile }) => {
      const view = BrowserWindow.getAllWindows()
        .flatMap((window) => window.contentView.children)
        .map((child) => child as Electron.WebContentsView)
        .find(
          (child) =>
            child.webContents?.getURL().startsWith(url) &&
            child.webContents.session.storagePath?.split(/[/\\]/u).at(-1) ===
              profile
        );

      if (!view?.getVisible()) {
        return { shown: false, drawn: false, frame: false };
      }

      const image = await view.webContents.capturePage();
      const pixels = image.toBitmap();
      const first = pixels.length >= 4 ? pixels.readUInt32LE(0) : 0;
      let drawn = false;

      for (let offset = 4; offset + 4 <= pixels.length; offset += 4) {
        if (pixels.readUInt32LE(offset) !== first) {
          drawn = true;
          break;
        }
      }

      const frame: unknown = await view.webContents.executeJavaScript(
        `new Promise((resolve) => {
          requestAnimationFrame(() => resolve(true));
          setTimeout(() => resolve(false), 1000);
        })`
      );

      return { shown: true, drawn, frame: frame === true };
    },
    { url: gmailUrl, profile: profileId }
  );

const PAINTS = { shown: true, drawn: true, frame: true };

test("each tab view is throttled once its first load has ended", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeTwoGmailProfiles(userDataDir, standIn.url);

  const app = await launchApp();

  await expect.poll(() => standIn.requests().gmail).toBe(2);
  await expect
    .poll(() => gmailThrottling(app, standIn.url))
    .toStrictEqual([
      ["a", true],
      ["b", true],
    ]);
  const views = await readTabViews(app);

  expect(
    views.map(({ partition, visible }) => [partition, visible])
  ).toStrictEqual([
    ["persist:a", true],
    ["persist:b", false],
  ]);
});

test("a profile's Gmail view loaded hidden and throttled after draws once its profile is selected", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeTwoGmailProfiles(userDataDir, standIn.url);

  const app = await launchApp();

  await expect
    .poll(() => gmailThrottling(app, standIn.url))
    .toStrictEqual([
      ["a", true],
      ["b", true],
    ]);
  await clickMenuItem(app, "profile.next");
  await expect
    .poll(() => gmailPaints(app, standIn.url, "b"))
    .toStrictEqual(PAINTS);
});

test("with Open in the background, each profile's Gmail view draws once the hidden window is shown and its profile selected", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeTwoGmailProfiles(userDataDir, standIn.url);
  await writeSettings(userDataDir, { openInBackground: true });

  const app = await launchApp();
  const windowShown = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some(
        (window) => window.contentView.children.length > 0 && window.isVisible()
      )
    );

  await expect
    .poll(() => gmailThrottling(app, standIn.url))
    .toStrictEqual([
      ["a", true],
      ["b", true],
    ]);
  expect(await windowShown()).toBe(false);

  // As a second launch, or a click on the Dock icon, would.
  await app.evaluate(({ app: electron }) => {
    electron.emit("second-instance", {}, [process.execPath], process.cwd());
  });
  await expect.poll(windowShown).toBe(true);
  await expect
    .poll(() => gmailPaints(app, standIn.url, "a"))
    .toStrictEqual(PAINTS);

  await clickMenuItem(app, "profile.next");
  await expect
    .poll(() => gmailPaints(app, standIn.url, "b"))
    .toStrictEqual(PAINTS);
});

/** Gmail, pinned, then Calendar and Drive, with Calendar selected. */
const writeThreeTabs = (userDataDir: string, standIn: StandIn) =>
  writeState(userDataDir, {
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
          { id: "d", app: "drive", url: standIn.driveUrl, title: DRIVE_TITLE },
        ],
        selectedTabId: "c",
      },
    ],
    selectedProfileId: "p",
  });

test("a middle click closes a tab that can close, focus staying where it was, and does nothing on a pinned one", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeThreeTabs(userDataDir, standIn);

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");

  await expect(tabs(shell)).toHaveText([
    STAND_IN_TITLE,
    CALENDAR_TITLE,
    DRIVE_TITLE,
  ]);
  await tab(shell, CALENDAR_TITLE).focus();

  await tab(shell, DRIVE_TITLE).click({ button: "middle" });
  await expect(tabs(shell)).toHaveText([STAND_IN_TITLE, CALENDAR_TITLE]);
  await expect(tab(shell, CALENDAR_TITLE)).toBeFocused();
  await expect(tab(shell, CALENDAR_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );

  await tab(shell, STAND_IN_TITLE).click({ button: "middle" });
  await expect(tabs(shell)).toHaveText([STAND_IN_TITLE, CALENDAR_TITLE]);
  await expect(tab(shell, CALENDAR_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );
});

const reopenEnabled = async (app: ElectronApplication) => {
  const { enabled } = await readMenuItem(app, "tab.reopen");

  return enabled;
};

test("Reopen Closed Tab puts a closed tab back where it was, selected, at its page and saved, the lower of Close Tabs Below's first, closes New tab, and is off with nothing to reopen or Google apps leaving Meru", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeThreeTabs(userDataDir, standIn);

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");

  await expect(tabs(shell)).toHaveCount(3);
  await expect.poll(() => reopenEnabled(app)).toBe(false);

  await tab(shell, DRIVE_TITLE).click();
  const drive = await findPage(app, standIn.driveUrl);

  await drive.evaluate(() => {
    location.hash = "reopened";
  });
  await shell
    .getByRole("button", { name: `Close ${DRIVE_TITLE}`, includeHidden: true })
    .click();
  await expect(tabs(shell)).toHaveText([STAND_IN_TITLE, CALENDAR_TITLE]);
  await expect.poll(() => reopenEnabled(app)).toBe(true);

  await pressInPage(app, standIn.calendarUrl, KEYS.reopenClosedTab);
  await expect(tabs(shell)).toHaveText([
    STAND_IN_TITLE,
    CALENDAR_TITLE,
    DRIVE_TITLE,
  ]);
  await expect(tab(shell, DRIVE_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect
    .poll(async () => {
      const { views } = await readViews(app);

      return views.filter(({ visible }) => visible).map(({ url }) => url);
    })
    .toStrictEqual([`${standIn.driveUrl}#reopened`]);
  await expect
    .poll(async () => {
      const profile = await readProfile(userDataDir);

      return profile.tabs.map(({ app: id }) => id);
    })
    .toStrictEqual(["gmail", "calendar", "drive"]);
  await expect.poll(() => reopenEnabled(app)).toBe(false);

  await openContextMenu(app, () =>
    tab(shell, STAND_IN_TITLE).click({ button: "right" })
  );
  await chooseContextMenuItem(app, "Close Tabs Below");
  await expect(tabs(shell)).toHaveCount(0);
  await clickMenuItem(app, "tab.reopen");
  await expect(tabs(shell)).toHaveText([STAND_IN_TITLE, DRIVE_TITLE]);

  // New tab covers the tab Reopen brings back, so it closes.
  await pressInPage(app, standIn.driveUrl, KEYS.newTab);
  const overlay = await findOverlayDocument(app);
  const launcher = overlay.getByRole("dialog", { name: "New tab" });

  await expect(launcher).toBeVisible();
  await clickMenuItem(app, "tab.reopen");
  await expect(launcher).toHaveCount(0);
  await expect(tabs(shell)).toHaveText([
    STAND_IN_TITLE,
    CALENDAR_TITLE,
    DRIVE_TITLE,
  ]);
  await expect(tab(shell, CALENDAR_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );

  await tab(shell, CALENDAR_TITLE).press("Delete");
  await expect(tabs(shell)).toHaveText([STAND_IN_TITLE, DRIVE_TITLE]);

  const settings = await openSettings(app);

  await expect.poll(() => reopenEnabled(app)).toBe(true);
  await openSection(settings, "Tabs & Google Apps");
  await switchNamed(settings, "Open Google apps in Meru").click();
  await expect(
    switchNamed(settings, "Open Google apps in Meru")
  ).not.toBeChecked();
  await expect.poll(() => reopenEnabled(app)).toBe(false);
});
