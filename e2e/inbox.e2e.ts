import type { ElectronApplication, Locator, Page } from "@playwright/test";
import { delay } from "es-toolkit";

import { TOAST_DURATION } from "#core/overlay.ts";
import type { Platform } from "#core/platform.ts";
import { mainWindowMinimumSize } from "#core/titlebar.ts";

import {
  clickMenuItem,
  expect,
  findPage,
  findOverlayDocument,
  isDrawn,
  readListHighlight,
  readMenuItem,
  readState,
  shownViews,
  test,
  writeSettings,
  writeState,
} from "./lib/app.ts";
import { pointTo } from "./lib/pointer.ts";
import { gmailOf, openProfiles, openSettings } from "./lib/settings.ts";
import {
  THEMES,
  emulateTheme,
  onlyWithShots,
  shootWindow,
  shotPath,
} from "./lib/shots.ts";
import type { StandIn, StandInMail } from "./lib/stand-in.ts";
import { messageLink, signIn } from "./lib/stand-in.ts";
import { solidPng, startIconService } from "./lib/stand-in/sender-icons.ts";

const PROFILES = [
  { id: "p0", name: "Home" },
  { id: "p1", name: "Work" },
  { id: "p2", name: "Club" },
];

const mail = (id: string, issued: string): StandInMail => ({
  id,
  subject: `Subject ${id}`,
  summary: `Summary ${id}`,
  senderName: `Sender ${id}`,
  senderAddress: `${id}@example.com`,
  issued,
});

const HOME_MAIL = [
  mail("a1", "2026-11-17T10:00:00Z"),
  mail("a3", "2026-11-17T08:00:00Z"),
];
const WORK_MAIL = [mail("b2", "2026-11-17T09:00:00Z")];

/** Waking polls every profile at once. */
const pollAll = (app: ElectronApplication) =>
  app.evaluate(({ powerMonitor }) => {
    powerMonitor.emit("resume");
  });

const profileTab = (shell: Page, name: string) =>
  shell
    .getByRole("group", { name: "Profiles" })
    .getByRole("button", { name: new RegExp(`^${name}`, "u") });

const inboxButton = (shell: Page) =>
  shell.getByRole("button", { name: "Unified inbox", exact: true });

const grid = (overlay: Page) =>
  overlay
    .getByRole("dialog", { name: "Unified inbox" })
    .getByRole("grid", { name: "Unread messages" });

const rowOf = (overlay: Page, subject: string) =>
  grid(overlay).getByRole("row", { name: new RegExp(subject, "u") });

/** The polite live region above the list, which says what a row waits for. */
const inboxStatus = (overlay: Page) =>
  overlay.getByRole("dialog", { name: "Unified inbox" }).getByRole("status");

/** An action's failure, in the toast region at the page area's foot. */
const failureNotice = (overlay: Page, text: string) =>
  overlay
    .getByRole("region", { name: /^Notifications/u })
    .getByText(text, { exact: true });

/** How opaque the row's profile cell draws what it holds. */
const opacityOf = (row: Locator) =>
  row
    .getByRole("gridcell")
    .first()
    .evaluate((cell) =>
      cell.firstElementChild
        ? getComputedStyle(cell.firstElementChild).opacity
        : ""
    );

/** The subject of each row, top to bottom, from the cell that shows it with the summary. */
const subjects = async (overlay: Page) => {
  const rows = await grid(overlay).getByRole("row").all();

  return Promise.all(
    rows.map((row) =>
      row
        .getByRole("gridcell")
        .nth(2)
        .getByText(/^Subject /u)
        .textContent()
    )
  );
};

/** The overlay's view, which the shell opened and draws the inbox in. */
const overlayShown = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows();
    // A crashed page's frame throws when read.
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- runs in main, which sees nothing outside
    const nameOf = (view: Electron.View) => {
      try {
        return (view as Electron.WebContentsView).webContents?.mainFrame.name;
      } catch {
        return "";
      }
    };

    return (window?.contentView.children ?? []).some(
      (view) =>
        nameOf(view) === "meru-overlay" &&
        view.getVisible() &&
        view.getBounds().width > 400
    );
  });

/**
 * Home and Work signed in with mail, Club signed out, Home selected; the
 * inbox is opened from the titlebar once every profile has been polled.
 */
const launch = async (
  launchApp: (env?: Record<string, string>) => Promise<ElectronApplication>,
  userDataDir: string,
  standIn: StandIn,
  settings?: object,
  profiles: object[] = PROFILES,
  env?: Record<string, string>
) => {
  await writeState(userDataDir, { profiles, selectedProfileId: "p0" });

  if (settings) {
    await writeSettings(userDataDir, settings);
  }

  standIn.setFeed("persist:p0", { unreadCount: 2, mail: HOME_MAIL });
  standIn.setFeed("persist:p1", { unreadCount: 1, mail: WORK_MAIL });

  const app = await launchApp(env);
  const shell = await findPage(app, "meru-app:");

  await findPage(app, standIn.url);
  await signIn(app, standIn, "p0");
  await signIn(app, standIn, "p1");
  await pollAll(app);
  await expect(profileTab(shell, "Home")).toHaveAccessibleName(
    "Home, 2 unread messages"
  );
  await expect(profileTab(shell, "Work")).toHaveAccessibleName(
    "Work, 1 unread message"
  );

  return { app, shell, overlay: await findOverlayDocument(app) };
};

/** Gives the profile its own value of the inbox setting, or takes it away. */
const setInboxOverride = (
  app: ElectronApplication,
  profileId: string,
  listed: boolean | undefined
) =>
  app.evaluate(
    async (_electron, [id, value]) => {
      const settings = Reflect.get(globalThis, "meruTestSettings") as {
        setOverride: (id: string, key: string, value: unknown) => Promise<void>;
        clearOverride: (id: string, key: string) => Promise<void>;
      };

      await (value === undefined
        ? settings.clearOverride(id, "unifiedInbox")
        : settings.setOverride(id, "unifiedInbox", value));
    },
    [profileId, listed] as const
  );

const openInbox = async (shell: Page, overlay: Page) => {
  await inboxButton(shell).click();
  await expect(grid(overlay)).toBeVisible();
};

test("lists every profile's mail newest first in an overlay over the page, says which profile has more, names no signed-out one, and closes from the menu", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell, overlay } = await launch(launchApp, userDataDir, standIn);
  const home = [{ url: standIn.url, partition: "persist:p0" }];

  standIn.setFeed("persist:p1", {
    unreadCount: 40,
    mail: WORK_MAIL.map((each) => ({
      ...each,
      senderName: "Ada Lovelace",
      senderAddress: "ada@example.com",
      contributors: [
        { name: "Ben Ng", address: "ben@example.com" },
        { name: "", address: "cy@example.com" },
      ],
    })),
  });
  await pollAll(app);
  await expect(profileTab(shell, "Work")).toHaveAccessibleName(
    "Work, 40 unread messages"
  );

  await expect(inboxButton(shell)).toHaveAttribute("aria-pressed", "false");
  await openInbox(shell, overlay);

  await expect(inboxButton(shell)).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() => subjects(overlay))
    .toStrictEqual(["Subject a1", "Subject b2", "Subject a3"]);

  const threeSenders = grid(overlay).getByRole("row", { name: /Subject b2/u });

  await expect(threeSenders).toContainText("Work");
  await expect(threeSenders.getByRole("gridcell").nth(1)).toHaveText(
    "Ada, Ben, cy"
  );
  await expect(threeSenders.getByRole("gridcell").nth(1)).toHaveAttribute(
    "title",
    "Ada Lovelace <ada@example.com>, Ben Ng <ben@example.com>, cy@example.com"
  );
  await expect(
    grid(overlay)
      .getByRole("row", { name: /Subject a1/u })
      .getByRole("gridcell")
      .nth(1)
  ).toHaveAttribute("title", "Sender a1 <a1@example.com>");
  await expect(overlay.getByText(/Club/u)).toHaveCount(0);
  await expect(
    overlay.getByText("Work: the newest 1 of 40 unread")
  ).toBeVisible();
  // The page stays in view under it, and Reload stays live for it.
  expect(await overlayShown(app)).toBeTruthy();
  await expect.poll(() => shownViews(app)).toStrictEqual(home);
  await expect(shell.getByRole("button", { name: "Reload" })).toBeEnabled();
  // Opening put focus on the first row.
  await expect(grid(overlay).getByRole("row").first()).toBeFocused();

  await clickMenuItem(app, "inbox.toggle");

  await expect(grid(overlay)).toBeHidden();
  await expect.poll(() => overlayShown(app)).toBeFalsy();
  await expect(shell.getByRole("button", { name: "Reload" })).toBeEnabled();
});

test("offers Save Current Search for the search Gmail shows only while the inbox is closed over it", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app } = await launch(launchApp, userDataDir, standIn);
  const view = await gmailOf(app, standIn, "p0");
  const save = () => readMenuItem(app, "savedSearch.save");

  await view.evaluate(() => {
    location.hash = "#search/budget";
  });
  await expect.poll(save).toMatchObject({ enabled: true });

  await clickMenuItem(app, "inbox.toggle");
  await expect
    .poll(() => readMenuItem(app, "inbox.toggle"))
    .toMatchObject({ checked: true });
  await expect.poll(save).toMatchObject({ enabled: false });

  await clickMenuItem(app, "inbox.toggle");
  await expect
    .poll(() => readMenuItem(app, "inbox.toggle"))
    .toMatchObject({ checked: false });
  await expect.poll(save).toMatchObject({ enabled: true });
});

test("Add profile in Settings closes an open inbox, as a page's Add another account does, since the new profile is selected", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell, overlay } = await launch(launchApp, userDataDir, standIn);
  const page = await openSettings(app);

  await openProfiles(page);
  await openInbox(shell, overlay);
  await page.getByRole("button", { name: "Add profile" }).click();

  await expect(grid(overlay)).toBeHidden();
  await expect(profileTab(shell, "Profile 2")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
});

test("leaves out an open inbox's rows of a profile set to stay out of it, and lists them again once that goes", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell, overlay } = await launch(launchApp, userDataDir, standIn);

  await openInbox(shell, overlay);
  await expect
    .poll(() => subjects(overlay))
    .toStrictEqual(["Subject a1", "Subject b2", "Subject a3"]);

  await setInboxOverride(app, "p1", false);

  await expect
    .poll(() => subjects(overlay))
    .toStrictEqual(["Subject a1", "Subject a3"]);
  await expect(grid(overlay).getByText("Work")).toHaveCount(0);

  await setInboxOverride(app, "p1", undefined);

  await expect
    .poll(() => subjects(overlay))
    .toStrictEqual(["Subject a1", "Subject b2", "Subject a3"]);

  await Promise.all(PROFILES.map(({ id }) => setInboxOverride(app, id, false)));

  await expect(
    emptyTitle(overlay, "No profiles in the Unified inbox")
  ).toBeVisible();
  await expect(grid(overlay)).toHaveAccessibleDescription(
    "No profiles in the Unified inbox Turn on Show in Unified inbox on a profile's page in Settings to see its unread mail here."
  );
  await expect(emptyTitle(overlay, "No mail to show yet")).toHaveCount(0);
  await expect(emptyTitle(overlay, "No unread messages")).toHaveCount(0);

  await setInboxOverride(app, "p1", undefined);

  await expect.poll(() => subjects(overlay)).toStrictEqual(["Subject b2"]);
  await expect(
    emptyTitle(overlay, "No profiles in the Unified inbox")
  ).toHaveCount(0);
});

test("reloads the page under it, as under any other overlay, and stays open", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell, overlay } = await launch(launchApp, userDataDir, standIn);
  const gmail = await findPage(app, standIn.url);

  standIn.setFeed("persist:p1", { unreadCount: 1, mail: WORK_MAIL });
  await pollAll(app);
  await openInbox(shell, overlay);
  await expect(shell.getByRole("button", { name: "Reload" })).toBeEnabled();

  await gmail.evaluate(() => Reflect.set(window, "kept", true));
  await clickMenuItem(app, "tab.reload");
  await expect
    .poll(() =>
      gmail
        .evaluate(() => Reflect.get(window, "kept") === true)
        // Asked while the page reloads.
        .catch(() => true)
    )
    .toBe(false);
  await expect(grid(overlay)).toBeVisible();
  expect(await overlayShown(app)).toBeTruthy();
});

/** The empty inbox: before any feed has been read, and once one read none unread. */
const emptyTitle = (overlay: Page, title: string) =>
  overlay.getByRole("dialog", { name: "Unified inbox" }).getByText(title);

test("says it has no mail to show yet while no profile's feed has been read, and that nothing is unread once one has", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: PROFILES,
    selectedProfileId: "p0",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const overlay = await findOverlayDocument(app);

  await findPage(app, standIn.url);
  // An empty grid has no height, so the open card is told by its words.
  await inboxButton(shell).click();
  await expect(emptyTitle(overlay, "No mail to show yet")).toBeVisible();
  await expect(grid(overlay)).toHaveAccessibleDescription(
    "No mail to show yet Unread mail appears here once a profile is signed in to Gmail."
  );
  await expect(emptyTitle(overlay, "No unread messages")).toHaveCount(0);

  standIn.setFeed("persist:p0", { unreadCount: 0, mail: [] });
  await signIn(app, standIn, "p0");
  await pollAll(app);

  await expect(emptyTitle(overlay, "No unread messages")).toBeVisible();
  await expect(emptyTitle(overlay, "No mail to show yet")).toHaveCount(0);
});

test("opens the selected row's message with Enter in its profile's Gmail, selecting the profile, and a click opens one too", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell, overlay } = await launch(launchApp, userDataDir, standIn);

  await openInbox(shell, overlay);
  await overlay.keyboard.press("ArrowDown");
  await expect(
    grid(overlay).getByRole("row", { name: /Subject b2/u })
  ).toBeFocused();
  await overlay.keyboard.press("Enter");

  await expect(grid(overlay)).toBeHidden();
  await expect(profileTab(shell, "Work")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect
    .poll(() => shownViews(app))
    .toStrictEqual([
      { url: messageLink(standIn.url, "b2"), partition: "persist:p1" },
    ]);

  await openInbox(shell, overlay);
  await grid(overlay)
    .getByRole("row", { name: /Subject a3/u })
    .click();

  await expect(grid(overlay)).toBeHidden();
  await expect(profileTab(shell, "Home")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect
    .poll(() => shownViews(app))
    .toStrictEqual([
      { url: messageLink(standIn.url, "a3"), partition: "persist:p0" },
    ]);
});

test("moves the one selected row to the pointer as it moves over a row, showing only that row's actions, keeping it as the pointer leaves and as the keys go on from there", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { shell, overlay } = await launch(launchApp, userDataDir, standIn);
  const list = grid(overlay);
  const inboxRow = (subject: string) =>
    list.getByRole("row", { name: new RegExp(subject, "u") });

  await openInbox(shell, overlay);
  await expect
    .poll(() => subjects(overlay))
    .toStrictEqual(["Subject a1", "Subject b2", "Subject a3"]);
  expect(await readListHighlight(list)).toStrictEqual({
    selected: [0],
    filled: [0],
  });

  await overlay.mouse.move(4, 4);
  await pointTo(overlay, inboxRow("Subject a3"));
  expect(await readListHighlight(list)).toStrictEqual({
    selected: [2],
    filled: [2],
  });
  await expect
    .poll(() =>
      isDrawn(inboxRow("Subject a3").getByRole("button", { name: "Archive" }))
    )
    .toBe(true);
  await expect
    .poll(() =>
      isDrawn(inboxRow("Subject a1").getByRole("button", { name: "Archive" }))
    )
    .toBe(false);

  await overlay.mouse.move(4, 4);
  expect(await readListHighlight(list)).toStrictEqual({
    selected: [2],
    filled: [2],
  });

  await pointTo(overlay, inboxRow("Subject a1"));
  await overlay.keyboard.press("ArrowDown");
  await expect(inboxRow("Subject b2")).toBeFocused();
  // The pointer, still over the first row, takes nothing back.
  await delay(200);
  expect(await readListHighlight(list)).toStrictEqual({
    selected: [1],
    filled: [1],
  });
});

test("moves on from the row the pointer selected when a key follows the move at once, before anything else runs", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { shell, overlay } = await launch(launchApp, userDataDir, standIn);
  const list = grid(overlay);

  await openInbox(shell, overlay);
  await overlay.keyboard.press("End");
  await expect(list.getByRole("row", { name: /Subject a3/u })).toBeFocused();

  // One task, as input that comes faster than the page draws lands.
  await overlay.evaluate(() => {
    const [first] = document.querySelectorAll('[role="grid"] tr');

    first?.dispatchEvent(
      new PointerEvent("pointermove", { bubbles: true, movementY: -1 })
    );
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })
    );
  });

  await expect(list.getByRole("row", { name: /Subject b2/u })).toBeFocused();
  expect(await readListHighlight(list)).toStrictEqual({
    selected: [1],
    filled: [1],
  });
});

/** The inbox open in the smallest window, the sidebar wide. */
const openSmallest = async (
  ...[launchApp, userDataDir, standIn]: Parameters<typeof launch>
) => {
  // A second tab each, so the sidebar shows.
  const launched = await launch(
    launchApp,
    userDataDir,
    standIn,
    undefined,
    PROFILES.map(({ id, name }) => ({
      id,
      name,
      tabs: [
        { id: `${id}-gmail`, app: "gmail", url: standIn.url, title: "" },
        {
          id: `${id}-c1`,
          app: "calendar",
          url: standIn.calendarUrl,
          title: "",
        },
      ],
      selectedTabId: `${id}-gmail`,
    }))
  );
  const { app, shell, overlay } = launched;

  // Less than the minimum, which the window keeps to.
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1, 1);
  });
  // The window's own width, which with no system frame is the page's too.
  await expect
    .poll(() =>
      app.evaluate(
        ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getSize()[0]
      )
    )
    .toBe(mainWindowMinimumSize(process.platform as Platform).width);
  await shell.getByRole("button", { name: "Expand sidebar" }).click();
  await openInbox(shell, overlay);

  return launched;
};

test("at the smallest window with the sidebar wide, keeps the selected row's time and its last action inside the card", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { overlay } = await openSmallest(launchApp, userDataDir, standIn);
  const card = overlay.getByRole("dialog", { name: "Unified inbox" });
  const first = grid(overlay).getByRole("row").first();
  const inside = async (part: typeof first) => {
    const [outer, inner] = await Promise.all([
      card.boundingBox(),
      part.boundingBox(),
    ]);

    return (
      outer !== null &&
      inner !== null &&
      inner.x >= outer.x &&
      inner.x + inner.width <= outer.x + outer.width
    );
  };

  await expect(first).toBeFocused();
  await expect(
    first.getByRole("button", { name: /^Report spam/u })
  ).toBeVisible();
  expect(await inside(first.getByRole("gridcell").nth(3))).toBeTruthy();
  // A row not selected shows its time rather than its actions.
  expect(
    await inside(grid(overlay).getByRole("row").nth(1).getByRole("time"))
  ).toBeTruthy();
  expect(
    await inside(first.getByRole("button", { name: /^Report spam/u }))
  ).toBeTruthy();
});

test("draws a waiting row at the smallest window with the sidebar wide, light and dark", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  onlyWithShots();

  const { app, shell, overlay } = await openSmallest(
    launchApp,
    userDataDir,
    standIn
  );
  const first = grid(overlay).getByRole("row").first();

  const release = standIn.holdActions();

  await overlay.keyboard.press("e");
  await expect(first).toHaveAttribute("aria-busy", "true");
  await overlay.mouse.move(4, 4);
  await shootThemes(app, shell, "inbox-waiting-smallest");
  release();
});

test("opens a row's message in Gmail where its profile's Gmail was closed", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell, overlay } = await launch(
    launchApp,
    userDataDir,
    standIn,
    undefined,
    PROFILES.map((profile) =>
      profile.id === "p1"
        ? { ...profile, tabs: [], selectedTabId: "" }
        : profile
    )
  );

  await openInbox(shell, overlay);
  await grid(overlay)
    .getByRole("row", { name: /Subject b2/u })
    .click();

  await expect(grid(overlay)).toBeHidden();
  await expect(profileTab(shell, "Work")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect
    .poll(() => shownViews(app))
    .toStrictEqual([
      { url: messageLink(standIn.url, "b2"), partition: "persist:p1" },
    ]);
  await expect
    .poll(async () => {
      const { profiles } = await readState<{
        profiles: { tabs?: { id: string }[]; selectedTabId?: string }[];
      }>(userDataDir);

      return [
        profiles[1]?.tabs?.map((tab) => tab.id),
        profiles[1]?.selectedTabId,
      ];
    })
    .toStrictEqual([["gmail"], "gmail"]);
});

test("keeps a row an action runs on in the list, dimmed and busy with no actions, sends it for the row's profile, and removes it once Gmail's feed no longer lists it, the count following", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { shell, overlay } = await launch(launchApp, userDataDir, standIn);

  standIn.setFeedAfterAction("persist:p1", { unreadCount: 0, mail: [] });
  standIn.setFeedAfterAction("persist:p0", {
    unreadCount: 1,
    mail: [HOME_MAIL[0] as StandInMail],
  });
  await openInbox(shell, overlay);

  const release = standIn.holdActions();
  const archived = rowOf(overlay, "Subject b2");

  // Gmail's keys: down to Work's row, and e archives it.
  await overlay.keyboard.press("j");
  await expect(archived).toBeFocused();
  await overlay.keyboard.press("e");

  await expect(archived).toHaveAttribute("aria-busy", "true");
  await expect(inboxStatus(overlay)).toHaveText("Archiving…");
  expect(await subjects(overlay)).toStrictEqual([
    "Subject a1",
    "Subject b2",
    "Subject a3",
  ]);
  expect(await opacityOf(archived)).toBe("0.5");
  await expect(archived.getByRole("button")).toHaveCount(0);
  await expect(archived.getByRole("gridcell").nth(3)).toHaveText("");
  await expect(archived).toBeFocused();
  // Its keys send nothing more while it waits.
  await overlay.keyboard.press("e");
  await overlay.keyboard.press("#");
  await expect.poll(() => standIn.actions).toHaveLength(1);
  release();

  // Counted first, as `subjects` waits for good on a row that leaves under it.
  await expect(grid(overlay).getByRole("row")).toHaveCount(2);
  expect(await subjects(overlay)).toStrictEqual(["Subject a1", "Subject a3"]);
  await expect(inboxStatus(overlay)).toHaveText("");
  // The row that took its place has the focus.
  await expect(
    grid(overlay).getByRole("row", { name: /Subject a3/u })
  ).toBeFocused();
  await expect(profileTab(shell, "Work")).toHaveAccessibleName("Work");

  // And a row's button, for the pointer.
  const row = grid(overlay).getByRole("row", { name: /Subject a3/u });

  await pointTo(overlay, row);
  await row.getByRole("button", { name: "Mark as read" }).click();

  await expect(grid(overlay).getByRole("row")).toHaveCount(1);
  expect(await subjects(overlay)).toStrictEqual(["Subject a1"]);
  await expect(profileTab(shell, "Home")).toHaveAccessibleName(
    "Home, 1 unread message"
  );
  expect(standIn.actions).toStrictEqual([
    { account: "persist:p1", code: 1, messageId: "b2" },
    { account: "persist:p0", code: 3, messageId: "a3" },
  ]);
});

test("keeps a row in the list while its action runs, opening it on Enter and still waiting on reopening, then puts it back to normal when Gmail refuses it, and says so", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell, overlay } = await launch(launchApp, userDataDir, standIn);
  const deleted = rowOf(overlay, "Subject a1");

  standIn.failActions("persist:p0");

  const release = standIn.holdActions();

  await openInbox(shell, overlay);
  await overlay.keyboard.press("#");

  await expect
    .poll(() => standIn.refusedActions)
    .toStrictEqual([{ account: "persist:p0", code: 9, messageId: "a1" }]);
  await expect(deleted).toHaveAttribute("aria-busy", "true");

  // Only its actions are off: Enter still opens it in its profile's Gmail.
  await overlay.keyboard.press("Enter");
  await expect(grid(overlay)).toBeHidden();
  await expect
    .poll(() => shownViews(app))
    .toStrictEqual([
      { url: messageLink(standIn.url, "a1"), partition: "persist:p0" },
    ]);
  await openInbox(shell, overlay);
  await expect(deleted).toHaveAttribute("aria-busy", "true");

  const first = grid(overlay).getByRole("row").first();
  const before = await first.boundingBox();
  const notice = failureNotice(overlay, "Couldn’t move the message to Trash.");

  release();

  await expect(notice).toBeVisible();
  // Nothing in the card moved for it.
  expect(await first.boundingBox()).toStrictEqual(before);

  // In view at the bottom right of the page area, as the main window's own
  // toasts are, once it has slid in.
  await expect
    .poll(async () => {
      const [box, view] = await Promise.all([
        notice.boundingBox(),
        overlay.evaluate(() => ({
          width: window.innerWidth,
          height: window.innerHeight,
        })),
      ]);

      return (
        box !== null &&
        box.x > view.width / 2 &&
        box.x + box.width <= view.width &&
        box.y > view.height / 2 &&
        box.y + box.height <= view.height
      );
    })
    .toBe(true);
  await expect(deleted).not.toHaveAttribute("aria-busy");
  await expect(deleted.getByRole("button", { name: "Delete" })).toBeVisible();
  expect(await opacityOf(deleted)).toBe("1");
  expect(await subjects(overlay)).toStrictEqual([
    "Subject a1",
    "Subject b2",
    "Subject a3",
  ]);
  expect(standIn.actions).toStrictEqual([]);

  // It leaves by itself, the inbox staying open and its rows where they were.
  await expect(notice).toBeHidden({ timeout: TOAST_DURATION + 5000 });
  await expect(grid(overlay)).toBeVisible();
  expect(await first.boundingBox()).toStrictEqual(before);
});

test("puts a row back to normal and says so when Gmail answers its action but its feed still lists the message after the recheck", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { shell, overlay } = await launch(launchApp, userDataDir, standIn);
  const read = rowOf(overlay, "Subject a1");

  await openInbox(shell, overlay);

  const release = standIn.holdActions();

  await overlay.keyboard.press("Shift+I");
  await expect(read).toHaveAttribute("aria-busy", "true");
  await expect(inboxStatus(overlay)).toHaveText("Marking as read…");
  release();

  await expect(
    failureNotice(overlay, "Couldn’t mark the message as read.")
  ).toBeVisible();
  await expect(read).not.toHaveAttribute("aria-busy");

  // A press on it closes it alone, not the inbox.
  await failureNotice(overlay, "Couldn’t mark the message as read.").click();
  await expect(
    failureNotice(overlay, "Couldn’t mark the message as read.")
  ).toBeHidden();
  await expect(grid(overlay)).toBeVisible();
  expect(await subjects(overlay)).toStrictEqual([
    "Subject a1",
    "Subject b2",
    "Subject a3",
  ]);
  expect(standIn.actions).toStrictEqual([
    { account: "persist:p0", code: 3, messageId: "a1" },
  ]);
});

test("closes as the shell reloads, which takes the overlay's document with it, and on Escape, a second click on its button, or the selected profile's button", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const {
    app,
    shell,
    overlay: first,
  } = await launch(launchApp, userDataDir, standIn);

  await openInbox(shell, first);
  await shell.reload();

  const overlay = await findOverlayDocument(app);

  await expect(inboxButton(shell)).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => overlayShown(app)).toBeFalsy();

  await openInbox(shell, overlay);
  await expect
    .poll(() => subjects(overlay))
    .toStrictEqual(["Subject a1", "Subject b2", "Subject a3"]);
  await expect(grid(overlay).getByRole("row").first()).toBeFocused();
  await overlay.keyboard.press("Escape");

  await expect(grid(overlay)).toBeHidden();
  await expect.poll(() => overlayShown(app)).toBeFalsy();

  // Its button closes what it opened rather than opening it again.
  await openInbox(shell, overlay);
  await inboxButton(shell).click();

  await expect(grid(overlay)).toBeHidden();
  await expect(inboxButton(shell)).toHaveAttribute("aria-pressed", "false");

  // Asking for what is selected already shows it.
  await openInbox(shell, overlay);
  await profileTab(shell, "Home").click();

  await expect(grid(overlay)).toBeHidden();
  await expect
    .poll(() => shownViews(app))
    .toStrictEqual([{ url: standIn.url, partition: "persist:p0" }]);
});

/**
 * Rows that stretch a row: a long subject and sender, a right-to-left
 * subject, no summary, no sender's name, and two, three and five senders,
 * one of them nameless, from domains with an icon and without.
 */
const SHOT_MAIL: StandInMail[] = [
  {
    id: "c4",
    subject: "Re: Lunch on Friday",
    summary: "Works for me, the usual place?",
    senderName: "Grace Hopper",
    senderAddress: "grace@a.example",
    contributors: [{ name: "Ben Ng", address: "ben@b.example" }],
    issued: new Date(Date.now() - 20 * 60_000).toISOString(),
  },
  {
    id: "c5",
    subject: "Re: The launch checklist",
    summary: "I added the last two items",
    senderName: "Ada Lovelace",
    senderAddress: "ada@a.example",
    contributors: [
      { name: "Ben Ng", address: "ben@b.example" },
      { name: "", address: "cy@c.example" },
    ],
    issued: new Date(Date.now() - 30 * 60_000).toISOString(),
  },
  {
    id: "c6",
    subject: "Re: Offsite venues",
    summary: "Let us decide by Wednesday",
    senderName: "Dee Okafor",
    senderAddress: "dee@d.example",
    contributors: [
      { name: "Ada Lovelace", address: "ada@a.example" },
      { name: "Ben Ng", address: "ben@b.example" },
      { name: "Eve Martin", address: "eve@c.example" },
      { name: "Finn O'Brien", address: "finn@d.example" },
    ],
    issued: new Date(Date.now() - 40 * 60_000).toISOString(),
  },
  {
    id: "c1",
    subject:
      "Quarterly planning: agenda, the budget review, hiring for the platform team and everything we did not get to last time",
    summary: "Hi all, before Thursday please read the attached notes and add",
    senderName: "Alexandra Konstantinidou-Featherstonehaugh",
    senderAddress: "alexandra.konstantinidou@example.com",
    issued: new Date(Date.now() - 60 * 60_000).toISOString(),
  },
  {
    id: "c2",
    subject: "שלום, הפגישה נדחתה ליום שלישי",
    summary: "נתראה בשבוע הבא",
    senderName: "דנה לוי",
    senderAddress: "dana@example.com",
    issued: "2026-11-02T09:00:00Z",
  },
  {
    id: "c3",
    subject: "Your receipt",
    summary: "",
    senderName: "",
    senderAddress: "receipts@example.com",
    issued: "2025-06-30T09:00:00Z",
  },
];

test("draws the empty inbox before and after a feed has been read, light and dark", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  onlyWithShots();

  await writeState(userDataDir, {
    profiles: PROFILES,
    selectedProfileId: "p0",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const overlay = await findOverlayDocument(app);

  await findPage(app, standIn.url);
  // An empty grid has no height, so the open card is told by its words.
  await inboxButton(shell).click();
  await expect(emptyTitle(overlay, "No mail to show yet")).toBeVisible();

  for (const theme of THEMES) {
    // oxlint-disable-next-line no-await-in-loop -- one scheme at a time
    await emulateTheme(app, theme);
    // oxlint-disable-next-line no-await-in-loop -- one scheme at a time
    await shootWindow(
      app,
      shell,
      shotPath("inbox-empty-unread-unknown", theme)
    );
  }

  standIn.setFeed("persist:p0", { unreadCount: 0, mail: [] });
  await signIn(app, standIn, "p0");
  await pollAll(app);
  await expect(emptyTitle(overlay, "No unread messages")).toBeVisible();

  for (const theme of THEMES) {
    // oxlint-disable-next-line no-await-in-loop -- one scheme at a time
    await emulateTheme(app, theme);
    // oxlint-disable-next-line no-await-in-loop -- one scheme at a time
    await shootWindow(app, shell, shotPath("inbox-empty", theme));
  }

  await Promise.all(PROFILES.map(({ id }) => setInboxOverride(app, id, false)));
  await expect(
    emptyTitle(overlay, "No profiles in the Unified inbox")
  ).toBeVisible();
  await shootThemes(app, shell, "inbox-empty-all-left-out");
});

/** The window drawn in each theme as `surface`. */
const shootThemes = async (
  app: ElectronApplication,
  shell: Page,
  surface: string
) => {
  for (const theme of THEMES) {
    // The inbox's overlay over the page, as the window shows both.
    // oxlint-disable-next-line no-await-in-loop -- one scheme at a time
    await emulateTheme(app, theme);
    // oxlint-disable-next-line no-await-in-loop -- one scheme at a time
    await shootWindow(app, shell, shotPath(surface, theme));
  }
};

/**
 * The inbox open over `SHOT_MAIL` and Home's mail, drawn in each theme as
 * `surface`; then its first row waiting on Archive, selected and not, the
 * second waiting too, and both back with the notice once Gmail's feed
 * still lists them.
 */
const shootInbox = async (
  { app, shell, overlay }: Awaited<ReturnType<typeof launch>>,
  standIn: StandIn,
  surface: string,
  drawn?: () => Promise<void>
) => {
  standIn.setFeed("persist:p1", { unreadCount: 40, mail: SHOT_MAIL });
  await pollAll(app);
  await expect(profileTab(shell, "Work")).toHaveAccessibleName(
    "Work, 40 unread messages"
  );
  await openInbox(shell, overlay);
  await expect(grid(overlay).getByRole("row")).toHaveCount(8);
  await drawn?.();
  // Away from the rows, so none shows its actions.
  await overlay.mouse.move(4, 4);
  await shootThemes(app, shell, surface);

  const rows = grid(overlay).getByRole("row");
  const release = standIn.holdActions();

  await overlay.keyboard.press("e");
  await expect(rows.nth(0)).toHaveAttribute("aria-busy", "true");
  await shootThemes(app, shell, `${surface}-waiting`);
  await overlay.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await shootThemes(app, shell, `${surface}-waiting-unselected`);
  await overlay.keyboard.press("e");
  await expect(rows.nth(1)).toHaveAttribute("aria-busy", "true");
  await shootThemes(app, shell, `${surface}-waiting-two`);
  release();
  await expect(rows.nth(0)).not.toHaveAttribute("aria-busy");
  await expect(rows.nth(1)).not.toHaveAttribute("aria-busy");
  await expect(
    failureNotice(overlay, "Couldn’t archive the message.")
  ).toBeVisible();
  await shootThemes(app, shell, `${surface}-refused`);
};

test("draws the inbox, its rows waiting and the notice of a refused action, light and dark", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  onlyWithShots();

  await shootInbox(
    await launch(launchApp, userDataDir, standIn),
    standIn,
    "inbox"
  );
});

test("draws the inbox with sender icons, up to three a row, its rows waiting and the notice of a refused action, light and dark", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  onlyWithShots();

  // c.example and example.com have none, so their senders show the fallback.
  const service = await startIconService({
    "a.example": solidPng([26, 115, 232]),
    "b.example": solidPng([217, 48, 37]),
    "d.example": solidPng([30, 142, 62]),
  });

  try {
    const launched = await launch(
      launchApp,
      userDataDir,
      standIn,
      { showSenderIcons: true },
      PROFILES,
      { MERU_TEST_SENDER_ICONS_URL: service.url }
    );

    await shootInbox(launched, standIn, "inbox-senders", async () => {
      // Each icon of a domain that has one has loaded: two in each row of
      // several senders, the third of c5's being c.example's fallback, and
      // three in c6's.
      await expect(
        grid(launched.overlay).getByAltText(/^[abd]\.example$/u)
      ).toHaveCount(2 + 2 + 3);
    });
  } finally {
    await service.close();
  }
});
