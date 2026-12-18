import { once } from "node:events";
import { readFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication } from "@playwright/test";

import {
  clickMenuItem,
  expect,
  findOverlayDocument,
  findPage,
  readState,
  test,
} from "./lib/app.ts";

/**
 * A terminal's Ctrl+C or `kill`, as a `pnpm dev` run is stopped; Windows has
 * no such signal, so it quits as the menu does.
 */
const quit = async (app: ElectronApplication) => {
  const child = app.process();
  const exited = once(child, "exit");

  if (process.platform === "win32") {
    await app.close();
  } else {
    child.kill("SIGTERM");
  }

  await exited;
};

test("quitting with Gmail's tab and a card open logs no interrupted quit", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const app = await launchApp();
  const mainLog = path.join(userDataDir, "logs", "main.log");

  await findPage(app, standIn.url);
  // Gmail's page reported its health, so its going at the quit refreshes
  // the menu, which reads the front tab's page.
  await expect
    .poll(() => readFile(mainLog, "utf-8").catch(() => ""), {
      timeout: 15_000,
    })
    .toContain("gmail-hooks-checked");
  const overlay = await findOverlayDocument(app);

  await clickMenuItem(app, "app.open");
  await expect(overlay.getByRole("dialog", { name: "New tab" })).toBeVisible();

  await quit(app);

  const log = await readFile(mainLog, "utf-8");

  expect(log).toContain("app-quitting");
  expect(log).not.toContain("quit-interrupted");
});

test("quitting within a second of Gmail's page moving keeps where it moved to", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const app = await launchApp();
  const view = await findPage(app, standIn.url);
  // Main has heard a move once its own view of the page reads it.
  const moveTo = async (hash: string) => {
    await view.evaluate((to) => {
      location.hash = to;
    }, hash);
    await expect
      .poll(() =>
        app.evaluate(
          ({ webContents }, to) =>
            webContents
              .getAllWebContents()
              .some((contents) => contents.getURL().endsWith(to)),
          hash
        )
      )
      .toBe(true);
  };

  // The second move waits for the page writer's second, which the quit
  // comes before.
  await moveTo("#first");
  await moveTo("#second");
  await quit(app);

  const { profiles } = await readState<{
    profiles: { tabs: { url: string }[] }[];
  }>(userDataDir);

  expect(profiles[0]?.tabs[0]?.url).toBe(`${standIn.url}#second`);
});
