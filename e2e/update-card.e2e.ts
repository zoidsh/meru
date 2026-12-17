// Updates go through the suite build's stand-in updater, which reaches no
// feed and never relaunches the app; the default browser is stubbed before
// anything would open in it.
import type { ElectronApplication, Page } from "@playwright/test";
import { delay } from "es-toolkit";

import { UPDATE_CARD_VIEW } from "#core/overlay.ts";

import {
  clickMenuItem,
  expect,
  findOverlayDocument,
  findPage,
  readMenuItem,
  readOpenedExternally,
  stubSystemBrowser,
  readState,
  sizeWindow,
  test,
  writeState,
} from "./lib/app.ts";
import { findTitlebar, readOwnWindows } from "./lib/own-window.ts";
import { OLDER_NOTES, answerReleases, githubRelease } from "./lib/releases.ts";
import { SETTINGS_URL, openSettings } from "./lib/settings.ts";
import {
  THEMES,
  emulateTheme,
  onlyWithShots,
  shootWindow,
  shotPath,
} from "./lib/shots.ts";
import { askedUpdater, emitUpdate } from "./lib/updates.ts";

const READY = "Meru 4.2.0 is ready. Restart to finish installing it.";
const UNVERIFIED =
  "Meru couldn't verify the downloaded update, so it wasn't installed.";

const ready = (app: ElectronApplication, version = "4.2.0") =>
  emitUpdate(
    app,
    { kind: "available", version },
    { kind: "downloaded", version }
  );

const unverified = (app: ElectronApplication) =>
  emitUpdate(
    app,
    { kind: "available", version: "4.2.1" },
    { kind: "error", signature: true }
  );

/** The card's buttons in the overlay's document, in their order. */
const cardButtons = (overlay: Page) =>
  overlay.getByRole("button").allTextContents();

/** The overlay's view: whether it shows, where, and whether it has the keys. */
const readOverlayView = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows();
    const view = window?.contentView.children
      .map((child) => child as Electron.WebContentsView)
      .find((child) => child.webContents.mainFrame.name === "meru-overlay");

    return {
      visible: view?.getVisible(),
      bounds: view?.getBounds(),
      focused: view?.webContents.isFocused(),
      area: window?.contentView.getBounds() ?? { width: 0, height: 0 },
    };
  });

const launch = async (launchApp: () => Promise<ElectronApplication>) => {
  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const overlay = await findOverlayDocument(app);

  await stubSystemBrowser(app);

  return { app, shell, overlay };
};

test("What's new on the card opens Settings on About with What's new at the ready version's release, opening no browser", async ({
  launchApp,
}) => {
  const { app, overlay } = await launch(launchApp);
  // The ready version last, below enough newer ones to scroll past.
  const newer = [8, 7, 6, 5, 4, 3, 2, 1].map((patch) =>
    githubRelease(patch + 1, `v4.2.${patch}`, "2026-11-20", OLDER_NOTES)
  );

  await answerReleases(app, [
    ...newer,
    githubRelease(1, "v4.2.0", "2026-11-10", "## Fixes\n\n- The one ready."),
  ]);
  await ready(app);
  await overlay.getByRole("button", { name: "What's new" }).click();

  const settings = await findPage(app, SETTINGS_URL);
  const dialog = settings.getByRole("dialog", { name: "What's new" });

  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("article", { name: "v4.2.0", exact: true })
  ).toBeInViewport();
  await expect(
    dialog.getByRole("article", { name: "v4.2.8", exact: true })
  ).not.toBeInViewport();
  expect(await readOpenedExternally(app)).toStrictEqual([]);

  // Closed, it stays closed as the page's state comes again.
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  // The dialog over it hid the page from the accessibility tree until now.
  await expect(settings.getByRole("heading", { level: 1 })).toHaveText("About");
  await emitUpdate(app, { kind: "checking" });
  await expect(dialog).toBeHidden();
});

test("shows a ready version at the page's bottom right without taking the keys; a card opened over it takes its place until it closes, and Later hides it until a newer version", async ({
  launchApp,
}) => {
  const { app, overlay } = await launch(launchApp);

  await ready(app);

  await expect(overlay.getByRole("status")).toHaveText(READY);
  expect(await cardButtons(overlay)).toStrictEqual([
    "What's new",
    "Later",
    "Restart now",
  ]);

  const view = await readOverlayView(app);
  const bounds = view.bounds ?? { x: 0, y: 0, width: 0, height: 0 };

  // The card's own view at the page area's bottom right, the pages beside it
  // taking their own presses.
  expect(view).toMatchObject({ visible: true, focused: false });
  expect([bounds.width, bounds.height, bounds.x + bounds.width]).toStrictEqual([
    UPDATE_CARD_VIEW.width,
    UPDATE_CARD_VIEW.height,
    view.area.width - 8,
  ]);

  // Tab moves among its buttons once a click has put the keys in it.
  await overlay.getByRole("status").click();
  await overlay.keyboard.press("Tab");
  await expect(
    overlay.getByRole("button", { name: "What's new" })
  ).toBeFocused();
  await overlay.keyboard.press("Tab");
  await expect(overlay.getByRole("button", { name: "Later" })).toBeFocused();

  // A card opened over it takes the view, and it comes back once that closes.
  await clickMenuItem(app, "downloads.toggle");
  await expect(
    overlay.getByRole("dialog", { name: "Downloads" })
  ).toBeVisible();
  await expect(overlay.getByRole("status")).toHaveCount(0);
  await overlay.keyboard.press("Escape");
  await expect(overlay.getByRole("status")).toHaveText(READY);

  // Later hides it through later checks of that version.
  await overlay.getByRole("button", { name: "Later" }).click();
  await expect(overlay.getByRole("status")).toHaveCount(0);
  await expect
    .poll(() => readOverlayView(app))
    .toMatchObject({ visible: false });
  await emitUpdate(
    app,
    { kind: "checking" },
    { kind: "available", version: "4.2.0" }
  );
  await expect(overlay.getByRole("status")).toHaveCount(0);

  // A newer version shows it again, and Escape in it is Later too.
  await ready(app, "4.2.1");
  await expect(overlay.getByRole("status")).toHaveText(
    "Meru 4.2.1 is ready. Restart to finish installing it."
  );
  await overlay.getByRole("button", { name: "Later" }).focus();
  await overlay.keyboard.press("Escape");
  await expect(overlay.getByRole("status")).toHaveCount(0);
});

/**
 * From now on, what the overlay's document shows each time it changes, one
 * entry for each run of the same: `drop`, `update` or `none`.
 */
const watchOverlay = (overlay: Page) =>
  overlay.evaluate((text) => {
    const seen: string[] = [];
    const note = () => {
      let kind = "none";

      if (document.querySelector("[data-drop-zone]")) {
        kind = "drop";
      } else if (document.body.textContent?.includes(text)) {
        kind = "update";
      }

      if (seen.at(-1) !== kind) {
        seen.push(kind);
      }
    };

    note();
    new MutationObserver(note).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    Reflect.set(globalThis, "meruTestOverlaySeen", seen);
  }, READY);

const overlaySeen = (overlay: Page) =>
  overlay.evaluate(
    () => Reflect.get(globalThis, "meruTestOverlaySeen") as string[]
  );

test("a tab drags under the card, which gives way to the drop overlay and stays away between drop zones until the drop", async ({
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
          { id: "c", app: "calendar", url: standIn.calendarUrl, title: "" },
          { id: "d", app: "drive", url: standIn.driveUrl, title: "" },
        ],
        selectedTabId: "c",
        splits: [
          {
            root: {
              direction: "row",
              children: [
                { size: 0.5, pane: "c" },
                { size: 0.5, pane: "d" },
              ],
            },
          },
        ],
      },
    ],
    selectedProfileId: "p",
  });

  const { app, shell, overlay } = await launch(launchApp);

  await findPage(app, standIn.calendarUrl);
  await findPage(app, standIn.driveUrl);
  await sizeWindow(app, 1000, 700);
  await ready(app);
  await expect(overlay.getByRole("status")).toHaveText(READY);

  const centre = (selector: string, across: number) =>
    shell.evaluate(
      ([each, share]) => {
        const box =
          document.querySelector(each)?.getBoundingClientRect() ??
          new DOMRect();

        return { x: box.x + box.width * share, y: box.y + box.height / 2 };
      },
      [selector, across] as const
    );
  const tab = await centre('[data-tab-id="d"]', 0.5);
  // Calendar's left half splits it; over Drive's own page `d` lands nothing.
  const onCalendar = await centre('[data-pane="c"]', 0.1);
  const onItself = await centre('[data-pane="d"]', 0.5);

  await watchOverlay(overlay);
  await shell.mouse.move(tab.x, tab.y);
  await shell.mouse.down();
  await shell.mouse.move(onCalendar.x, onCalendar.y, { steps: 8 });
  await expect.poll(() => overlaySeen(overlay)).toContain("drop");
  await shell.mouse.move(onItself.x, onItself.y, { steps: 4 });
  await expect.poll(() => overlaySeen(overlay)).toContain("none");
  // Long enough for a card coming back between the zones to show.
  await delay(300);
  await shell.mouse.move(onCalendar.x, onCalendar.y, { steps: 4 });
  await expect
    .poll(() => overlaySeen(overlay))
    .toStrictEqual(["update", "drop", "none", "drop"]);
  await shell.mouse.up();

  await expect
    .poll(async () => {
      const { profiles } = await readState<{
        profiles: {
          splits?: { root: { children: { pane: string }[] } }[];
        }[];
      }>(userDataDir);

      return profiles[0]?.splits?.[0]?.root.children.map(({ pane }) => pane);
    })
    .toStrictEqual(["d", "c"]);
  await expect(overlay.getByRole("status")).toHaveText(READY);
});

/** Ten Calendar tabs after Gmail, none of them loaded. */
const CALENDARS = Array.from({ length: 10 }, (_, index) => `c${index}`);

test("Restart now installs only once the quit has saved what it saves", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          ...CALENDARS.map((id) => ({
            id,
            app: "calendar",
            url: standIn.calendarUrl,
            title: "",
          })),
        ],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "p",
  });

  const { app, overlay } = await launch(launchApp);
  const log: string[] = [];

  app.process().stderr?.on("data", (chunk: Buffer) => {
    log.push(chunk.toString());
  });
  await ready(app);
  await expect(overlay.getByRole("status")).toHaveText(READY);

  const closed = app.waitForEvent("close");

  // Nine moves that reverse the Calendar tabs are sent in the same turn as
  // the click, so their writes, each after the one ahead of it and no two
  // leaving the same order, are still out as the quit begins. The overlay's
  // document reaches the shell's calls through its opener, the shell. The
  // app can exit before the evaluation answers, which then rejects with the
  // closed target, and only with that.
  await overlay
    .getByRole("button", { name: "Restart now" })
    .evaluate((button: HTMLElement, ids) => {
      const { calls } = Reflect.get(window.opener as object, "meru") as {
        calls: {
          moveTab: (request: {
            profileId: string;
            tabId: string;
            before?: string;
          }) => Promise<void>;
        };
      };

      for (const [index, tabId] of ids.entries()) {
        const before = ids[index - 1];

        if (before !== undefined) {
          void calls.moveTab({ profileId: "p", tabId, before });
        }
      }

      button.click();
    }, CALENDARS)
    .catch((error: unknown) => {
      if (
        !(error instanceof Error) ||
        !error.message.includes(
          "Target page, context or browser has been closed"
        )
      ) {
        throw error;
      }
    });
  await closed;

  const stored = await readState<{ profiles: { tabs: { id: string }[] }[] }>(
    userDataDir
  );

  expect(log.join("")).toContain("meruTestUpdater: quit and install");
  expect(
    stored.profiles[0]?.tabs.map(({ id }) => id).filter((id) => id !== "gmail")
  ).toStrictEqual(CALENDARS.toReversed());
});

test("says a version could not be verified, Download opening its release page and Close putting it away", async ({
  launchApp,
}) => {
  const { app, overlay } = await launch(launchApp);

  await ready(app);
  await unverified(app);

  await expect(overlay.getByRole("status")).toHaveText(UNVERIFIED);
  expect(await cardButtons(overlay)).toStrictEqual(["Close", "Download"]);

  await overlay.getByRole("button", { name: "Download" }).click();
  await expect
    .poll(() => readOpenedExternally(app))
    .toStrictEqual(["https://github.com/zoidsh/meru/releases/tag/v4.2.1"]);
  await overlay.getByRole("button", { name: "Close" }).click();
  await expect(overlay.getByRole("status")).toHaveCount(0);
});

test("shows only in the main window, never in a tab's own window or in Settings", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          { id: "c", app: "calendar", url: standIn.calendarUrl, title: "" },
        ],
        selectedTabId: "c",
      },
    ],
    selectedProfileId: "p",
  });

  const { app, overlay } = await launch(launchApp);

  await findPage(app, standIn.calendarUrl);
  await clickMenuItem(app, "tab.moveToNewWindow");

  const titlebar = await findTitlebar(app);

  await ready(app);
  await expect(overlay.getByRole("status")).toHaveText(READY);

  const settings = await openSettings(app);

  await expect(settings.getByText(READY)).toHaveCount(0);
  await expect(titlebar.getByText(READY)).toHaveCount(0);

  const [window] = await readOwnWindows(app);

  expect(window?.views.map((view) => view.name)).not.toContain("meru-overlay");
});

test.describe("Check for Updates…", () => {
  test("opens Settings on About and checks there", async ({ launchApp }) => {
    const { app } = await launch(launchApp);

    await expect
      .poll(() => readMenuItem(app, "app.checkForUpdates"))
      .toStrictEqual({
        label: "Check for Updates…",
        enabled: true,
        checked: false,
      });
    // The launch's check, which the stand-in leaves running.
    await expect.poll(() => askedUpdater(app)).toMatchObject({ checks: 1 });
    await emitUpdate(app, { kind: "notAvailable" });
    await clickMenuItem(app, "app.checkForUpdates");

    const page = await findPage(app, SETTINGS_URL);

    await expect(page.getByRole("heading", { level: 1 })).toHaveText("About");
    await expect(
      page.getByRole("main").getByText("Checking for updates…")
    ).toBeVisible();
    expect(await askedUpdater(app)).toMatchObject({ checks: 2 });

    // About already shown and scrolled down: chosen again, it shows from its
    // top, where the check's status is.
    const main = page.getByRole("main");

    await emitUpdate(app, { kind: "notAvailable" });
    // The page's scroller is the one child of main.
    await main.evaluate((element) => {
      const scroller = element.firstElementChild as HTMLElement;
      const spacer = document.createElement("div");

      spacer.style.height = "4000px";
      scroller.append(spacer);
      scroller.scrollTop = scroller.scrollHeight;
    });
    expect(
      await main.evaluate((element) => element.firstElementChild?.scrollTop)
    ).toBeGreaterThan(0);
    await clickMenuItem(app, "app.checkForUpdates");
    await expect(main.getByText("Checking for updates…")).toBeInViewport();
    expect(
      await main.evaluate((element) => element.firstElementChild?.scrollTop)
    ).toBe(0);
  });
});

test.describe("shots", () => {
  test.beforeEach(onlyWithShots);

  for (const [name, show, text] of [
    ["update-card-ready", ready, READY],
    [
      "update-card-unverified",
      async (app: ElectronApplication) => {
        await ready(app);
        await unverified(app);
      },
      UNVERIFIED,
    ],
  ] as const) {
    test(`the ${name.replace("update-card-", "")} card in the main window, light and dark`, async ({
      launchApp,
    }) => {
      const { app, shell, overlay } = await launch(launchApp);

      await show(app);
      await expect(overlay.getByRole("status")).toHaveText(text);

      for (const theme of THEMES) {
        // oxlint-disable-next-line no-await-in-loop -- one theme at a time
        await emulateTheme(app, theme);
        // oxlint-disable-next-line no-await-in-loop -- one after another
        await shootWindow(app, shell, shotPath(name, theme));
      }
    });
  }
});
