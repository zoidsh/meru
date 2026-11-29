import { readFile } from "node:fs/promises";

import { operatingSystemLabel } from "#core/operating-system.ts";
import type { Platform } from "#core/platform.ts";
import {
  GMAIL_SHORTCUTS_URL,
  MERU_WEBSITE_URL,
  SUPPORT_ADDRESS,
} from "#core/support.ts";

import {
  clickMenuItem,
  expect,
  readOpenedExternally,
  stubSystemBrowser,
  test,
} from "./lib/app.ts";
import { openSection, openSettings } from "./lib/settings.ts";

/** A `mailto:` link's fields as a mail app reads them, or the URL as it is. */
const fields = (link: string) => {
  const url = new URL(link);

  return url.protocol === "mailto:"
    ? {
        to: url.pathname,
        subject: url.searchParams.get("subject"),
        body: url.searchParams.get("body"),
      }
    : link;
};

test("Help opens Meru's website and Gmail's shortcuts in the default browser and starts each email to support, an issue's with only Meru's version and the system's", async ({
  launchApp,
}) => {
  const app = await launchApp();
  const settings = await openSettings(app);

  // Signed out, the selected profile's Gmail can compose nothing, so each
  // email goes to the system's mail app, whose stand-in keeps it from
  // opening, as Meru's own links do.
  await openSection(settings, "Profiles");
  await expect(
    settings.getByRole("main").getByText("Not signed in")
  ).toBeVisible();
  await stubSystemBrowser(app);

  for (const id of [
    "help.website",
    "help.gmailShortcuts",
    "help.askQuestion",
    "help.requestFeature",
    "help.reportIssue",
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- one item after another, in order
    await clickMenuItem(app, id);
  }

  const system = await app.evaluate(({ app: electronApp }) => ({
    name: electronApp.getName(),
    version: electronApp.getVersion(),
    systemVersion: process.getSystemVersion(),
    arch: process.arch,
    platform: process.platform,
  }));
  const operatingSystem = operatingSystemLabel({
    platform: system.platform as Platform,
    systemVersion: system.systemVersion,
    osRelease:
      system.platform === "linux"
        ? await readFile("/etc/os-release", "utf-8")
        : undefined,
    arch: system.arch,
  });

  await expect
    .poll(async () => {
      const opened = await readOpenedExternally(app);

      return opened.map(fields);
    })
    .toStrictEqual([
      MERU_WEBSITE_URL,
      GMAIL_SHORTCUTS_URL,
      { to: SUPPORT_ADDRESS, subject: "Question: ", body: null },
      { to: SUPPORT_ADDRESS, subject: "Feature request: ", body: null },
      {
        to: SUPPORT_ADDRESS,
        subject: "Issue: ",
        body: `\n\n${system.name} ${system.version} on ${operatingSystem}`,
      },
    ]);
});
