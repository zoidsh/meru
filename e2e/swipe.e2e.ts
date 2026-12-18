import type { ElectronApplication } from "@playwright/test";

import { expect, findPage, test, writeState } from "./lib/app.ts";
import { findTitlebar } from "./lib/own-window.ts";
import { NEXT_WEEK_PATH } from "./lib/stand-in.ts";

/**
 * AppKit's navigation swipe as Electron reports it, emitted on the window,
 * since a real one needs a trackpad and the pointer over the window.
 */
const swipe = (
  app: ElectronApplication,
  window: "main" | "own",
  direction: "left" | "right"
) =>
  app.evaluate(
    ({ BaseWindow, BrowserWindow }, wanted) => {
      BaseWindow.getAllWindows()
        .find(
          (candidate) =>
            candidate instanceof BrowserWindow === (wanted.window === "main")
        )
        ?.emit("swipe", {}, wanted.direction);
    },
    { window, direction }
  );

test.skip(process.platform !== "darwin", "Only macOS swipes between pages");

test("a swipe left over the main window takes its front page back, and a swipe right forward again", async ({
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
        ],
        selectedTabId: "c",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const bar = shell.getByRole("banner", { name: "Title bar" });
  const back = bar.getByRole("button", { name: "Back" });
  const forward = bar.getByRole("button", { name: "Forward" });
  const calendar = await findPage(app, standIn.calendarUrl);

  await calendar.getByRole("link", { name: "Next week" }).click();
  await expect(calendar).toHaveURL(
    new URL(NEXT_WEEK_PATH, standIn.calendarUrl).href
  );
  await expect(back).toBeEnabled();

  await swipe(app, "main", "left");

  await expect(back).toBeDisabled();
  await expect(forward).toBeEnabled();

  await swipe(app, "main", "right");

  await expect(back).toBeEnabled();
  await expect(forward).toBeDisabled();
});

test("a swipe over a tab's own window takes that tab's page back and forward", async ({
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
            title: "",
            ownWindow: true,
          },
        ],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();

  await findPage(app, "meru-app:");

  const titlebar = await findTitlebar(app);
  const calendar = await findPage(app, standIn.calendarUrl);
  const bar = titlebar.getByRole("banner", { name: "Title bar" });
  const back = bar.getByRole("button", { name: "Back" });
  const forward = bar.getByRole("button", { name: "Forward" });

  await calendar.getByRole("link", { name: "Next week" }).click();
  await expect(calendar).toHaveURL(
    new URL(NEXT_WEEK_PATH, standIn.calendarUrl).href
  );
  await expect(back).toBeEnabled();

  await swipe(app, "own", "left");

  await expect(back).toBeDisabled();
  await expect(forward).toBeEnabled();

  await swipe(app, "own", "right");

  await expect(back).toBeEnabled();
  await expect(forward).toBeDisabled();
});
