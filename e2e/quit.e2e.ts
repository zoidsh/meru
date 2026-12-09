import { once } from "node:events";
import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  clickMenuItem,
  expect,
  findOverlayDocument,
  findPage,
  test,
} from "./lib/app.ts";

test("quitting with Gmail's tab and a card open logs no interrupted quit", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const app = await launchApp();

  await findPage(app, standIn.url);
  const overlay = await findOverlayDocument(app);

  await clickMenuItem(app, "app.open");
  await expect(overlay.getByRole("dialog", { name: "New tab" })).toBeVisible();

  const child = app.process();
  const exited = once(child, "exit");

  // A terminal's Ctrl+C or `kill`, as a `pnpm dev` run is stopped; Windows has
  // no such signal, so it quits as the menu does.
  if (process.platform === "win32") {
    await app.close();
  } else {
    child.kill("SIGTERM");
  }

  await exited;

  const log = await readFile(
    path.join(userDataDir, "logs", "main.log"),
    "utf-8"
  );

  expect(log).toContain("app-quitting");
  expect(log).not.toContain("quit-interrupted");
});
