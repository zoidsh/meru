// Email links handed to Meru: through the stand-in for macOS's `open-url`
// and through a real second launch's arguments. The compose window loads the
// Gmail stand-in, never the network, and the profile question is a card in
// the main window's overlay, answered through it.
import { writeFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication, Page } from "@playwright/test";
import { delay } from "es-toolkit";

import { DAY, MERU_PRO_URL } from "#core/entitlement.ts";
import { composeUrl } from "#core/mailto.ts";

import {
  NO_TRIAL,
  SHELL_URL,
  expect,
  findOverlayDocument,
  findPage,
  readOpenedExternally,
  readState,
  stubSystemBrowser,
  test,
  writeSettings,
  writeState,
} from "./lib/app.ts";
import {
  emitSettingsFocus,
  openSection,
  openSettings,
  scopeTab,
  switchNamed,
} from "./lib/settings.ts";
import {
  THEMES,
  emulateTheme,
  onlyWithShots,
  shootWindow,
  shotPath,
} from "./lib/shots.ts";
import {
  ELSEWHERE_URL,
  answerUndoLate,
  showSentNotice,
} from "./lib/stand-in.ts";
import type { StandIn } from "./lib/stand-in.ts";

const LINK =
  "mailto:someone@example.com?subject=Hello&cc=other@example.com&body=Line%20one";
const PRO_NEEDED = "Opening email links in Meru needs Meru Pro.";

/** Hands `url` in as macOS's `open-url` does. */
const openUrl = (app: ElectronApplication, url: string) =>
  app.evaluate(({ app: electron }, link) => {
    electron.emit("open-url", { preventDefault: () => false }, link);
  }, url);

/** Each window showing a compose address, with the profile whose session it is in. */
const composeWindows = (app: ElectronApplication) =>
  app.evaluate(
    ({ BrowserWindow, session }, profileIds) =>
      BrowserWindow.getAllWindows()
        .filter((window) =>
          window.webContents.getURL().includes("extsrc=mailto")
        )
        .map((window) => ({
          url: window.webContents.getURL(),
          profileId: profileIds.find(
            (id) =>
              session.fromPartition(`persist:${id}`) ===
              window.webContents.session
          ),
          size: window.getSize(),
          visible: window.isVisible(),
        })),
    ["personal", "work"]
  );

const QUESTION = "Which profile should write this email?";

/** The profile question's card in the main window's overlay. */
const question = (overlay: Page) =>
  overlay.getByRole("dialog", { name: QUESTION });

/** How many of the app's documents show the Pro toast's words. */
const toastsShown = async (app: ElectronApplication) => {
  const counts = await Promise.all(
    app
      .windows()
      .filter((page) => !page.isClosed())
      .map((page) =>
        page
          .getByText(PRO_NEEDED, { exact: true })
          .count()
          .catch(() => 0)
      )
  );

  return counts.reduce((sum, count) => sum + count, 0);
};

/** The main window's visibility. */
const mainWindowVisible = (app: ElectronApplication) =>
  app.evaluate(
    ({ BrowserWindow }, shellUrl) =>
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().startsWith(shellUrl))
        ?.isVisible() ?? false,
    SHELL_URL
  );

const gmailTab = (standIn: StandIn) => ({
  id: "gmail",
  app: "gmail",
  url: standIn.url,
  title: "",
  pinned: true,
  openAtLaunch: true,
});

/** Personal alone, or Personal and Work, each with its Gmail tab. */
const seedProfiles = (
  userDataDir: string,
  standIn: StandIn,
  names: readonly string[]
) =>
  writeState(userDataDir, {
    profiles: names.map((name) => ({
      id: name.toLowerCase(),
      name,
      tabs: [gmailTab(standIn)],
      selectedTabId: "gmail",
    })),
    selectedProfileId: "personal",
  });

/** Seeds what the entitlement stand-in remembers of this install. */
const writeStub = (userDataDir: string, record: object) =>
  writeFile(
    path.join(userDataDir, "entitlement-stub.json"),
    JSON.stringify({ licenses: {}, ...record })
  );

const entitlementSnapshot = (app: ElectronApplication) =>
  app.evaluate(() =>
    (
      Reflect.get(globalThis, "meruTestEntitlement") as {
        snapshot: () => { status: string; trialChoicePending: boolean };
      }
    ).snapshot()
  );

test("a mailto link opens a compose window in the one profile's session, asking nothing and adding no tab, Compose in a new window on or not", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Personal"]);
  await writeSettings(userDataDir, { openComposeInNewWindow: true });

  const app = await launchApp();

  await findPage(app, standIn.url);
  // Main saves the page's title a moment after it loads, which would
  // otherwise land between the two reads below.
  await expect
    .poll(async () => {
      const { profiles } = await readState<{
        profiles: { tabs: { title: string }[] }[];
      }>(userDataDir);

      return profiles[0]?.tabs[0]?.title;
    })
    .toBe("Gmail stand-in");

  const before = await readState<{ profiles: { tabs: unknown[] }[] }>(
    userDataDir
  );

  await openUrl(app, LINK);

  await expect
    .poll(() => composeWindows(app))
    .toStrictEqual([
      {
        url: composeUrl(standIn.url, LINK),
        profileId: "personal",
        size: [800, 600],
        visible: true,
      },
    ]);
  await expect(question(await findOverlayDocument(app))).toHaveCount(0);
  const after = await readState<typeof before>(userDataDir);

  expect(after.profiles[0]?.tabs).toStrictEqual(before.profiles[0]?.tabs);

  // Quitting with it open saves as ever, and nothing brings it back.
  await app.close();

  const saved = await readState<typeof before>(userDataDir);
  const again = await launchApp();

  await findPage(again, standIn.url);
  await delay(500);
  expect(saved.profiles[0]?.tabs).toStrictEqual(before.profiles[0]?.tabs);
  expect(await composeWindows(again)).toStrictEqual([]);
});

test("a link in the compose window leaves for the default browser, as one in Gmail's pop-out does", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Personal"]);

  const app = await launchApp();

  await findPage(app, standIn.url);
  await stubSystemBrowser(app);
  await openUrl(app, LINK);

  const compose = await findPage(app, composeUrl(standIn.url, LINK));

  await compose.getByRole("link", { name: "Another site" }).click();

  await expect
    .poll(() => readOpenedExternally(app))
    .toStrictEqual([ELSEWHERE_URL]);
  expect(compose.isClosed()).toBeFalsy();
});

/** Whether the one compose window shows, or none is left. */
const composeShown = async (app: ElectronApplication) => {
  const windows = await composeWindows(app);

  return windows.length === 0 ? "closed" : windows[0]?.visible;
};

/** Whether the one compose window's page slows its timers while hidden. */
const composeThrottled = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((window) => window.webContents.getURL().includes("extsrc=mailto"))
      ?.webContents.getBackgroundThrottling()
  );

/** The main window's notice that the email was sent. */
const sentToast = (overlay: Page) =>
  overlay
    .getByRole("region", { name: "Notifications" })
    .getByText("Message sent", { exact: true });

/** Counts presses of Gmail's Undo in the stand-in's sent notice. */
const countUndoPresses = (compose: Page) =>
  compose.evaluate(() => {
    Reflect.set(globalThis, "undoPresses", 0);
    document.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.id === "link_undo") {
        Reflect.set(
          globalThis,
          "undoPresses",
          (Reflect.get(globalThis, "undoPresses") as number) + 1
        );
      }
    });
  });

/** A compose window opened for a link, Close compose window after sending on or off. */
const openCompose = async (
  launchApp: () => Promise<ElectronApplication>,
  userDataDir: string,
  standIn: StandIn,
  closeAfterSend: boolean
) => {
  await seedProfiles(userDataDir, standIn, ["Personal"]);
  await writeSettings(userDataDir, {
    closeComposeWindowAfterSend: closeAfterSend,
  });

  const app = await launchApp();
  const view = await findPage(app, standIn.url);

  await openUrl(app, LINK);

  const compose = await findPage(app, composeUrl(standIn.url, LINK));

  return { app, view, compose, overlay: await findOverlayDocument(app) };
};

/** Turns Close compose window after sending on or off in the running app. */
const writeSettingLive = (app: ElectronApplication, value: boolean) =>
  app.evaluate(async (_electron, on) => {
    const settings = Reflect.get(globalThis, "meruTestSettings") as {
      set: (key: string, value: unknown) => Promise<void>;
    };

    await settings.set("closeComposeWindowAfterSend", on);
  }, value);

test("with Close compose window after sending on, a sent email's window hides at once, and Undo presses Gmail's own and shows it again", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, view, compose, overlay } = await openCompose(
    launchApp,
    userDataDir,
    standIn,
    true
  );

  // The tab's own page is never told to watch.
  await showSentNotice(view, true);
  await delay(500);
  await expect(sentToast(overlay)).toHaveCount(0);

  await countUndoPresses(compose);
  await showSentNotice(compose, true);
  await expect.poll(() => composeShown(app)).toBe(false);
  await expect(sentToast(overlay)).toBeVisible();
  // Hidden, its page's timers keep time, Gmail's send among them.
  expect(await composeThrottled(app)).toBe(false);

  await overlay
    .getByRole("region", { name: "Notifications" })
    .getByRole("button", { name: "Undo" })
    .click();

  await expect
    .poll(() => compose.evaluate(() => Reflect.get(globalThis, "undoPresses")))
    .toBe(1);
  await expect.poll(() => composeShown(app)).toBe(true);
  await expect(sentToast(overlay)).toHaveCount(0);
  expect(await composeThrottled(app)).toBe(true);

  // Gmail takes its notice away as it undoes, and the draft stays open.
  await showSentNotice(compose, false);
  await delay(500);
  expect(await composeShown(app)).toBe(true);
});

test("with Close compose window after sending on, a sent email's window closes once Gmail's notice has gone, the toast going with it", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, compose, overlay } = await openCompose(
    launchApp,
    userDataDir,
    standIn,
    true
  );

  await showSentNotice(compose, true);
  await expect(sentToast(overlay)).toBeVisible();
  // A shorter undo period than the toast's: its Undo would do nothing.
  await showSentNotice(compose, false);
  await expect(sentToast(overlay)).toHaveCount(0);
  await expect.poll(() => composeShown(app)).toBe("closed");
});

test("with Close compose window after sending on, a sent email's window waits hidden for its notice to go after the toast ends", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, compose, overlay } = await openCompose(
    launchApp,
    userDataDir,
    standIn,
    true
  );

  await showSentNotice(compose, true);
  await expect(sentToast(overlay)).toBeVisible();
  await expect(sentToast(overlay)).toHaveCount(0, { timeout: 12_000 });
  expect(await composeShown(app)).toBe(false);

  await showSentNotice(compose, false);
  await expect.poll(() => composeShown(app)).toBe("closed");
});

test("with Close compose window after sending off, a sent email's window stays as it is and nothing is said", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, compose, overlay } = await openCompose(
    launchApp,
    userDataDir,
    standIn,
    false
  );

  await showSentNotice(compose, true);
  await delay(500);
  await showSentNotice(compose, false);
  await delay(500);

  expect(await composeShown(app)).toBe(true);
  await expect(sentToast(overlay)).toHaveCount(0);
});

/** Hides the main window, as closing it does on macOS. */
const hideMainWindow = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }, shellUrl) => {
    BrowserWindow.getAllWindows()
      .find((window) => window.webContents.getURL().startsWith(shellUrl))
      ?.hide();
  }, SHELL_URL);

/** Gmail's own Undo in the page: its bar goes and the draft comes back. */
const undoInPage = (compose: Page) =>
  compose.evaluate(() => {
    document.querySelector(".b8.UC")?.remove();
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div data-compose-id="1">Draft</div>'
    );
  });

test("with the main window hidden, a sent email's window stays as Gmail leaves it, its own Undo in view, and closes once the notice has gone", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, compose, overlay } = await openCompose(
    launchApp,
    userDataDir,
    standIn,
    true
  );

  await hideMainWindow(app);
  await expect.poll(() => mainWindowVisible(app)).toBe(false);
  await showSentNotice(compose, true);
  await delay(500);

  expect(await composeShown(app)).toBe(true);
  await expect(sentToast(overlay)).toHaveCount(0);

  await showSentNotice(compose, false);
  await expect.poll(() => composeShown(app)).toBe("closed");
  expect(await mainWindowVisible(app)).toBe(false);
});

test("a window left in view whose send Gmail's own Undo takes back stays, though the draft comes back a second later", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, compose } = await openCompose(
    launchApp,
    userDataDir,
    standIn,
    true
  );

  await hideMainWindow(app);
  await answerUndoLate(compose, 1000);
  await showSentNotice(compose, true);
  await delay(500);
  await compose.getByRole("link", { name: "Undo" }).click();
  await delay(2500);

  expect(await composeShown(app)).toBe(true);
  await expect(compose.getByText("Draft", { exact: true })).toBeVisible();
});

test("a window left in view whose send Gmail's keyboard Undo takes back stays once its draft is back", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, compose } = await openCompose(
    launchApp,
    userDataDir,
    standIn,
    true
  );

  await hideMainWindow(app);
  await showSentNotice(compose, true);
  await delay(500);
  await undoInPage(compose);
  await delay(1500);

  expect(await composeShown(app)).toBe(true);
});

test("a window left in view whose send Gmail's keyboard Undo takes back by reloading it, its page telling nothing, is let go at once, so its next send is closed after", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, compose, overlay } = await openCompose(
    launchApp,
    userDataDir,
    standIn,
    true
  );

  await hideMainWindow(app);
  await expect.poll(() => mainWindowVisible(app)).toBe(false);
  await showSentNotice(compose, true);
  await delay(500);
  // Live, the bar goes and Gmail loads the draft into a new document before
  // the old one's fallback looks.
  await showSentNotice(compose, false);
  await compose.reload();
  await delay(500);

  expect(await composeShown(app)).toBe(true);

  await app.evaluate(({ BrowserWindow }, shellUrl) => {
    BrowserWindow.getAllWindows()
      .find((window) => window.webContents.getURL().startsWith(shellUrl))
      ?.showInactive();
  }, SHELL_URL);
  await expect.poll(() => mainWindowVisible(app)).toBe(true);
  await showSentNotice(compose, true);

  await expect.poll(() => composeShown(app)).toBe(false);
  await expect(sentToast(overlay)).toBeVisible();
});

test("Undo in the main window shows the hidden window again and keeps it, though Gmail brings the draft back a second later", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, compose, overlay } = await openCompose(
    launchApp,
    userDataDir,
    standIn,
    true
  );

  await answerUndoLate(compose, 1000);
  await showSentNotice(compose, true);
  await expect(sentToast(overlay)).toBeVisible();
  await overlay
    .getByRole("region", { name: "Notifications" })
    .getByRole("button", { name: "Undo" })
    .click();
  await expect.poll(() => composeShown(app)).toBe(true);
  await delay(2500);

  expect(await composeShown(app)).toBe(true);
  await expect(compose.getByText("Draft", { exact: true })).toBeVisible();
});

test("with the profile question open for another link, a sent email's window stays in view and the question stays, answered as ever", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Personal", "Work"]);
  await writeSettings(userDataDir, { closeComposeWindowAfterSend: true });

  const app = await launchApp();
  const overlay = await findOverlayDocument(app);
  const card = question(overlay);

  await findPage(app, standIn.url);
  await openUrl(app, LINK);
  await card.getByRole("button", { name: "Personal" }).click();

  const compose = await findPage(app, composeUrl(standIn.url, LINK));
  const second = "mailto:second@example.com";

  await openUrl(app, second);
  await expect(card).toBeVisible();
  await showSentNotice(compose, true);
  await delay(500);

  await expect(card).toBeVisible();
  await expect(sentToast(overlay)).toHaveCount(0);
  await expect
    .poll(() => composeWindows(app))
    .toMatchObject([{ visible: true }]);

  await card.getByRole("button", { name: "Work" }).click();
  await expect
    .poll(() => composeWindows(app))
    .toStrictEqual(
      expect.arrayContaining([
        expect.objectContaining({ profileId: "personal" }),
        expect.objectContaining({ profileId: "work" }),
      ])
    );

  await showSentNotice(compose, false);
  await expect.poll(() => compose.isClosed()).toBeTruthy();
});

test("a sent email's hidden window finishes as it started once Close compose window after sending goes off: Undo still takes the send back", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, compose, overlay } = await openCompose(
    launchApp,
    userDataDir,
    standIn,
    true
  );

  await countUndoPresses(compose);
  await showSentNotice(compose, true);
  await expect(sentToast(overlay)).toBeVisible();
  await writeSettingLive(app, false);
  await overlay
    .getByRole("region", { name: "Notifications" })
    .getByRole("button", { name: "Undo" })
    .click();

  await expect
    .poll(() => compose.evaluate(() => Reflect.get(globalThis, "undoPresses")))
    .toBe(1);
  await expect.poll(() => composeShown(app)).toBe(true);
});

test("a sent email's hidden window finishes as it started once Close compose window after sending goes off: it closes as its notice goes", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, compose, overlay } = await openCompose(
    launchApp,
    userDataDir,
    standIn,
    true
  );

  await showSentNotice(compose, true);
  await expect(sentToast(overlay)).toBeVisible();
  await writeSettingLive(app, false);
  await showSentNotice(compose, false);
  await expect.poll(() => composeShown(app)).toBe("closed");
});

test("a second launch's link opens a compose window, and anything but mailto is ignored", async ({
  launchApp,
  spawnApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Personal"]);

  const app = await launchApp();

  await findPage(app, standIn.url);

  // One URL per launch, as the last argument, as the system passes it:
  // Electron on Windows guards what follows a URL on its command line. A
  // second launch hands its arguments over and quits.
  expect(await spawnApp(["https://example.com/"]).exited).toBe(0);
  await delay(500);
  expect(await composeWindows(app)).toStrictEqual([]);

  expect(await spawnApp([LINK]).exited).toBe(0);
  await expect
    // Sorted by profile, since the system lists the newest window first.
    .poll(async () => {
      const windows = await composeWindows(app);

      return windows.toSorted((a, b) =>
        (a.profileId ?? "").localeCompare(b.profileId ?? "")
      );
    })
    .toMatchObject([
      { url: composeUrl(standIn.url, LINK), profileId: "personal" },
    ]);
});

test("with two profiles Meru asks in its window which one writes, showing the hidden window for it, and opens the compose window in the one picked", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Personal", "Work"]);
  await writeSettings(userDataDir, { openInBackground: true });

  const app = await launchApp();
  const overlay = await findOverlayDocument(app);
  const card = question(overlay);

  await findPage(app, standIn.url);
  await openUrl(app, LINK);

  await expect(card).toBeVisible();
  await expect.poll(() => mainWindowVisible(app)).toBe(true);
  await expect(card.getByRole("listitem")).toHaveText(["Personal", "Work"]);
  await expect(card.getByRole("button", { name: "Personal" })).toBeFocused();
  await card.getByRole("button", { name: "Work" }).click();

  await expect
    .poll(() => composeWindows(app))
    .toMatchObject([{ url: composeUrl(standIn.url, LINK), profileId: "work" }]);
  await expect(card).toHaveCount(0);
});

test("the keys pick in the profile question: Down moves to the next profile and Enter picks it", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Personal", "Work"]);

  const app = await launchApp();
  const overlay = await findOverlayDocument(app);
  const card = question(overlay);

  await findPage(app, standIn.url);
  await openUrl(app, LINK);
  await expect(card.getByRole("button", { name: "Personal" })).toBeFocused();
  await overlay.keyboard.press("ArrowDown");
  await expect(card.getByRole("button", { name: "Work" })).toBeFocused();
  await overlay.keyboard.press("Enter");

  await expect
    .poll(() => composeWindows(app))
    .toMatchObject([{ profileId: "work" }]);
});

test("Cancel, Escape and a press beside the profile question each open nothing", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Personal", "Work"]);

  const app = await launchApp();
  const overlay = await findOverlayDocument(app);
  const card = question(overlay);
  const dismissals = [
    () => card.getByRole("button", { name: "Cancel" }).click(),
    () => overlay.keyboard.press("Escape"),
    () => overlay.mouse.click(8, 8),
  ];

  await findPage(app, standIn.url);

  for (const dismiss of dismissals) {
    // oxlint-disable-next-line no-await-in-loop -- one link after another
    await openUrl(app, LINK);
    // oxlint-disable-next-line no-await-in-loop -- one link after another
    await expect(card).toBeVisible();
    // oxlint-disable-next-line no-await-in-loop -- one link after another
    await dismiss();
    // oxlint-disable-next-line no-await-in-loop -- one link after another
    await expect(card).toHaveCount(0);
  }

  await delay(500);
  expect(await composeWindows(app)).toStrictEqual([]);
});

test("closing the main window while the question waits drops that link, and the next one shows the window and asks again", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Personal", "Work"]);
  // With the tray shown, closing the main window hides it on every platform.
  await writeSettings(userDataDir, { tray: true });

  const app = await launchApp();
  const overlay = await findOverlayDocument(app);
  const card = question(overlay);
  const second = "mailto:another@example.com";

  await findPage(app, standIn.url);
  await openUrl(app, LINK);
  await expect(card).toBeVisible();
  await app.evaluate(({ BrowserWindow }, shellUrl) => {
    BrowserWindow.getAllWindows()
      .find((window) => window.webContents.getURL().startsWith(shellUrl))
      ?.close();
  }, SHELL_URL);
  await expect.poll(() => mainWindowVisible(app)).toBe(false);
  await expect(card).toHaveCount(0);

  await openUrl(app, second);
  await expect.poll(() => mainWindowVisible(app)).toBe(true);
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Work" }).click();

  await expect
    .poll(() => composeWindows(app))
    .toMatchObject([
      { url: composeUrl(standIn.url, second), profileId: "work" },
    ]);
});

test("a second link while the question waits is asked about once the first is answered", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Personal", "Work"]);

  const app = await launchApp();
  const overlay = await findOverlayDocument(app);
  const card = question(overlay);
  const second = "mailto:another@example.com";

  await findPage(app, standIn.url);
  await openUrl(app, LINK);
  await openUrl(app, second);
  await card.getByRole("button", { name: "Personal" }).click();
  await expect
    .poll(() => composeWindows(app))
    .toMatchObject([{ url: composeUrl(standIn.url, LINK) }]);
  await card.getByRole("button", { name: "Work" }).click();

  await expect
    // Sorted by profile, since the system lists the newest window first.
    .poll(async () => {
      const windows = await composeWindows(app);

      return windows.toSorted((a, b) =>
        (a.profileId ?? "").localeCompare(b.profileId ?? "")
      );
    })
    .toMatchObject([
      { url: composeUrl(standIn.url, LINK), profileId: "personal" },
      { url: composeUrl(standIn.url, second), profileId: "work" },
    ]);
});

test.describe("shots", () => {
  test.beforeEach(onlyWithShots);

  test("the profile question over the main window, light and dark", async ({
    launchApp,
    userDataDir,
    standIn,
  }) => {
    await seedProfiles(userDataDir, standIn, ["Personal", "Work"]);

    const app = await launchApp();
    const shell = await findPage(app, SHELL_URL);
    const overlay = await findOverlayDocument(app);

    await findPage(app, standIn.url);
    await openUrl(app, LINK);
    await expect(question(overlay)).toBeVisible();

    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop -- one theme at a time
      await emulateTheme(app, theme);
      // oxlint-disable-next-line no-await-in-loop -- one theme at a time
      await shootWindow(
        app,
        shell,
        shotPath("email-link-profile-question", theme)
      );
    }
  });
});

test("without Meru Pro a link opens nothing and says so in a toast, showing the hidden main window for it, with Upgrade opening Meru Pro's pricing", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Personal", "Work"]);
  await writeStub(userDataDir, { trialStartedAt: Date.now() - 15 * DAY });
  await writeSettings(userDataDir, { openInBackground: true });

  const app = await launchApp(NO_TRIAL);
  const overlay = await findOverlayDocument(app);

  await expect
    .poll(() => entitlementSnapshot(app))
    .toMatchObject({ status: "trialEnded" });
  await openUrl(app, LINK);

  await expect(overlay.getByText(PRO_NEEDED, { exact: true })).toBeVisible();
  await expect.poll(() => mainWindowVisible(app)).toBe(true);
  await expect(question(overlay)).toHaveCount(0);
  expect(await composeWindows(app)).toStrictEqual([]);

  await overlay
    .getByRole("region", { name: "Notifications" })
    .getByRole("button", { name: "Upgrade" })
    .click();
  await expect
    .poll(() => readOpenedExternally(app))
    .toStrictEqual([MERU_PRO_URL]);
  await expect(overlay.getByText(PRO_NEEDED, { exact: true })).toHaveCount(0);
});

test("a link that comes while the trial-ended screen waits is answered once the person has chosen", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Personal", "Work"]);
  await writeStub(userDataDir, { trialStartedAt: Date.now() - 15 * DAY });

  // The launch after the one that found the trial ended asks first.
  const first = await launchApp(NO_TRIAL);

  await findPage(first, SHELL_URL);
  await expect
    .poll(() => entitlementSnapshot(first))
    .toMatchObject({ status: "trialEnded", trialChoicePending: true });
  await first.close();

  const app = await launchApp(NO_TRIAL);
  const shell = await findPage(app, SHELL_URL);
  const choose = shell.getByRole("button", {
    name: "Continue with Free Version",
  });

  await expect(choose).toBeVisible();
  await openUrl(app, LINK);
  await delay(500);

  expect(await toastsShown(app)).toBe(0);

  await choose.click();

  const overlay = await findOverlayDocument(app);

  await expect(overlay.getByText(PRO_NEEDED, { exact: true })).toBeVisible();
  await expect(question(overlay)).toHaveCount(0);
  expect(await composeWindows(app)).toStrictEqual([]);
});

const SWITCH = "Open email links in Meru";
const WINDOWS_BUTTON = "Open Windows Settings";
const onWindows = process.platform === "win32";

/** What the suite's stand-in for the system's mail handler was asked. */
const mailHandler = (
  app: ElectronApplication,
  field: "calls" | "settingsOpened"
) =>
  app.evaluate(
    (_electron, name) =>
      (
        Reflect.get(globalThis, "meruTestMailHandler") as
          | Record<string, unknown>
          | undefined
      )?.[name],
    field
  );

/** Sets what the stand-in answers, as the system would hold it. */
const setMailHandler = (
  app: ElectronApplication,
  values: { real?: boolean; isDefault?: boolean }
) =>
  app.evaluate((_electron, given) => {
    Object.assign(
      Reflect.get(globalThis, "meruTestMailHandler") as object,
      given
    );
  }, values);

const openGeneral = async (app: ElectronApplication) => {
  const page = await openSettings(app);

  await openSection(page, "General");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("General");

  return page;
};

const group = (page: Page, name: string) =>
  page.getByRole("group", { name, exact: true });

/** Where each group's top is on the page, in the order named. */
const tops = (page: Page, names: readonly string[]) =>
  Promise.all(
    names.map(async (name) => {
      const box = await group(page, name).boundingBox();

      return box?.y;
    })
  );

test.describe("the General page's Email links", () => {
  test("come after Startup, a switch on macOS and Linux and a button to Windows Settings on Windows", async ({
    app,
  }) => {
    const page = await openGeneral(app);

    await expect(group(page, "Email links")).toBeVisible();

    const [startup = 0, emailLinks = 0, downloads = 0] = await tops(page, [
      "Startup",
      "Email links",
      "Downloads",
    ]);

    expect(startup).toBeLessThan(emailLinks);
    expect(emailLinks).toBeLessThan(downloads);

    if (onWindows) {
      const button = page.getByRole("button", { name: WINDOWS_BUTTON });

      await expect(button).toBeEnabled();
      await expect(button).toHaveAccessibleDescription(
        "To open email links in Meru, choose it in Windows Settings."
      );
      await expect(switchNamed(page, SWITCH)).toHaveCount(0);
    } else {
      const toggle = switchNamed(page, SWITCH);

      await expect(toggle).not.toBeChecked();
      await expect(toggle).toHaveAccessibleDescription(
        "If you have more than one profile, Meru asks which one to use."
      );
      await expect(
        page.getByRole("button", { name: WINDOWS_BUTTON })
      ).toHaveCount(0);
    }
  });

  test("the switch makes Meru the mail handler, and off gives the links back on macOS while Linux keeps it on", async ({
    app,
  }) => {
    test.skip(onWindows, "Windows chooses the mail app in its own settings");

    const page = await openGeneral(app);
    const toggle = switchNamed(page, SWITCH);

    await toggle.click();
    await expect(toggle).toBeChecked();

    if (process.platform === "linux") {
      await expect(toggle).toBeDisabled();
      await expect(toggle).toHaveAccessibleDescription(
        "Meru opens email links. To change this, choose another app in your system settings."
      );
      expect(await mailHandler(app, "calls")).toStrictEqual([true]);

      return;
    }

    await toggle.click();
    await expect(toggle).not.toBeChecked();
    expect(await mailHandler(app, "calls")).toStrictEqual([true, false]);
  });

  test("the system's answer is read again as the Settings window regains focus", async ({
    app,
  }) => {
    const page = await openGeneral(app);

    await setMailHandler(app, { isDefault: true });
    await emitSettingsFocus(app, "blur");
    await emitSettingsFocus(app, "focus");

    await (onWindows
      ? expect(
          page.getByRole("button", { name: WINDOWS_BUTTON })
        ).toHaveAccessibleDescription("Meru opens email links.")
      : expect(switchNamed(page, SWITCH)).toBeChecked());
  });

  test("Open Windows Settings opens Default apps through the stand-in", async ({
    app,
  }) => {
    test.skip(!onWindows, "Only Windows has the button");

    const page = await openGeneral(app);

    await page.getByRole("button", { name: WINDOWS_BUTTON }).click();

    await expect.poll(() => mailHandler(app, "settingsOpened")).toBe(1);
  });

  test("a build that is not a release's shows the row disabled, saying it can open none", async ({
    app,
  }) => {
    // Set once main has wired it, before the Settings window reads it.
    await expect.poll(() => mailHandler(app, "calls")).toStrictEqual([]);
    await setMailHandler(app, { real: false });

    const page = await openGeneral(app);
    const control = onWindows
      ? page.getByRole("button", { name: WINDOWS_BUTTON })
      : switchNamed(page, SWITCH);

    await expect(control).toBeDisabled();
    await expect(control).toHaveAccessibleDescription(
      "This development build can't open email links."
    );
  });

  test("on the free version the row is a Pro row, disabled while Meru does not hold the links", async ({
    launchApp,
    userDataDir,
    standIn,
  }) => {
    await seedProfiles(userDataDir, standIn, ["Personal"]);
    await writeStub(userDataDir, { trialStartedAt: Date.now() - 15 * DAY });

    const app = await launchApp(NO_TRIAL);

    await findPage(app, SHELL_URL);
    await expect
      .poll(() => entitlementSnapshot(app))
      .toMatchObject({ status: "trialEnded" });

    const page = await openGeneral(app);
    const label = onWindows ? "Default mail app" : SWITCH;
    const control = onWindows
      ? page.getByRole("button", { name: WINDOWS_BUTTON })
      : switchNamed(page, SWITCH);

    await expect(
      page.getByRole("button", { name: `Meru Pro ${label}`, exact: true })
    ).toBeVisible();
    await expect(control).toBeDisabled();
  });

  test("after the trial ends, a person who made Meru the mail app can still give the links back", async ({
    launchApp,
    userDataDir,
    standIn,
  }) => {
    await seedProfiles(userDataDir, standIn, ["Personal"]);
    await writeStub(userDataDir, { trialStartedAt: Date.now() - 15 * DAY });

    const app = await launchApp(NO_TRIAL);

    await findPage(app, SHELL_URL);
    await expect
      .poll(() => entitlementSnapshot(app))
      .toMatchObject({ status: "trialEnded" });
    const page = await openGeneral(app);

    // Turned on during the trial, as the system still holds it, and read
    // again as the Settings window regains the focus.
    await setMailHandler(app, { isDefault: true });
    await emitSettingsFocus(app, "blur");
    await emitSettingsFocus(app, "focus");

    if (onWindows) {
      const button = page.getByRole("button", { name: WINDOWS_BUTTON });

      await expect(button).toBeEnabled();
      await button.click();
      await expect.poll(() => mailHandler(app, "settingsOpened")).toBe(1);

      return;
    }

    const toggle = switchNamed(page, SWITCH);

    await expect(toggle).toBeChecked();

    if (process.platform === "linux") {
      await expect(toggle).toBeDisabled();
      await expect(toggle).toHaveAccessibleDescription(
        "Meru opens email links. To change this, choose another app in your system settings."
      );

      return;
    }

    await toggle.click();
    await expect(toggle).not.toBeChecked();
    expect(await mailHandler(app, "calls")).toStrictEqual([false]);
    await expect(toggle).toBeDisabled();
  });

  test("are left out of a profile's scope", async ({
    launchApp,
    userDataDir,
    standIn,
  }) => {
    await seedProfiles(userDataDir, standIn, ["Personal", "Work"]);

    const app = await launchApp();
    const page = await openGeneral(app);

    await expect(group(page, "Email links")).toBeVisible();
    await scopeTab(page, "Work").click();
    await expect(group(page, "Downloads")).toBeVisible();
    await expect(group(page, "Email links")).toHaveCount(0);
  });
});
