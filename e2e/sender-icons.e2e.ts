import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication, Page } from "@playwright/test";

import { DAY } from "#core/entitlement.ts";

import { NO_TRIAL, expect, findPage, test, writeSettings } from "./lib/app.ts";
import { openSection, openSettings, switchNamed } from "./lib/settings.ts";
import { THEMES, emulateTheme, onlyWithShots, shotPath } from "./lib/shots.ts";
import { solidPng, startIconService } from "./lib/stand-in/sender-icons.ts";

const LABEL = "Show sender icons";

const ICONS = {
  "a.example": solidPng([26, 115, 232]),
  "b.example": solidPng([217, 48, 37]),
};

/** Gmail's list as its live page draws it, cut to the senders' cells. */
const ROWS = [
  ["ada", ["ada@a.example"]],
  // A thread whose first sender is from b.example, a later one from a.example.
  ["bea", ["bea@B.Example", "ada@a.example"]],
  // A domain the service has no icon for.
  ["cy", ["cy@c.example"]],
] as const;

const showRows = (gmail: Page) =>
  gmail.evaluate((rows) => {
    const table = document.querySelector('[gh="tl"] table');

    if (table) {
      table.innerHTML = rows
        .map(
          ([id, addresses]) =>
            `<tr role="row" id="${id}"><td><div class="yW">${addresses
              .map(
                (address) =>
                  `<span class="bA4"><span class="yP" email="${address}">${id}</span></span>`
              )
              .join(", ")}</div></td></tr>`
        )
        .join("");
    }
  }, ROWS);

/**
 * Each row's first sender as drawn: the icon before it, the room kept for
 * one, and where its name starts.
 */
const drawn = (gmail: Page) =>
  gmail.evaluate(() =>
    [...document.querySelectorAll('[gh="tl"] tr[role="row"]')].map((row) => {
      const sender = row.querySelector("[email]") as Element;
      const before = getComputedStyle(sender, "::before");
      const name = document.createRange();

      name.selectNodeContents(sender);

      return {
        row: row.id,
        icon: before.backgroundImage.startsWith('url("data:image/png;base64,'),
        room: before.content === '""' ? before.width : "none",
        nameAt: Math.round(name.getBoundingClientRect().left),
      };
    })
  );

/** Whether the page's health check has reported the rows' senders. */
const senderHookMatched = (app: ElectronApplication) =>
  app.evaluate(() =>
    (
      Reflect.get(globalThis, "meruTestGmailPage") as {
        health: { hooks: Record<string, string> }[];
      }
    ).health.some(({ hooks }) => hooks.sender === "matched")
  );

const openGmailSettings = async (app: ElectronApplication) => {
  const page = await openSettings(app);

  await openSection(page, "Gmail");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Gmail");

  return page;
};

test("on, each row of Gmail's list shows its first sender's icon, fetched once a domain with no cookie, a row without one keeps its names in line, and off takes them away", async ({
  launchApp,
  standIn,
}) => {
  const service = await startIconService(ICONS);

  try {
    const app = await launchApp({ MERU_TEST_SENDER_ICONS_URL: service.url });
    const gmail = await findPage(app, standIn.url);

    await showRows(gmail);
    // A cookie of the profile's session on the service's host, ports aside,
    // which any request sent with the profile's cookies would carry.
    await gmail.evaluate(() =>
      cookieStore.set({ name: "profile", value: "signed-in", path: "/" })
    );

    const off = await drawn(gmail);

    expect(off.map(({ icon, room }) => [icon, room])).toStrictEqual([
      [false, "none"],
      [false, "none"],
      [false, "none"],
    ]);

    const page = await openGmailSettings(app);

    await expect(switchNamed(page, LABEL)).toHaveAccessibleDescription(
      "Shows each sender's website icon in your inbox. Meru fetches the icons itself, without your account."
    );
    await switchNamed(page, LABEL).click();

    const nameAt = (off[0]?.nameAt ?? 0) + 24;

    await expect
      .poll(() => drawn(gmail))
      .toStrictEqual([
        { row: "ada", icon: true, room: "16px", nameAt },
        { row: "bea", icon: true, room: "16px", nameAt },
        { row: "cy", icon: false, room: "16px", nameAt },
      ]);
    // Each domain once, b.example in lower case, carrying neither the
    // profile's cookie nor any the service set.
    expect(
      service.requests.toSorted((a, b) =>
        String(a.domain).localeCompare(String(b.domain))
      )
    ).toStrictEqual(
      ["a.example", "b.example", "c.example"].map((domain) => ({
        domain,
        size: "32",
        cookie: undefined,
        referer: undefined,
      }))
    );
    expect(
      await gmail.evaluate(async () => {
        const cookie = await cookieStore.get("profile");

        return cookie?.value;
      })
    ).toBe("signed-in");

    await switchNamed(page, LABEL).click();
    await expect.poll(() => drawn(gmail)).toStrictEqual(off);
  } finally {
    await service.close();
  }
});

test("the free version shows no icon and asks for none, shows the switch as a Pro row, and keeps it stored on", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const service = await startIconService(ICONS);

  try {
    await writeSettings(userDataDir, { showSenderIcons: true });
    // A trial the entitlement's stand-in remembers as ended.
    await writeFile(
      path.join(userDataDir, "entitlement-stub.json"),
      JSON.stringify({ trialStartedAt: Date.now() - 15 * DAY, licenses: {} })
    );

    const app = await launchApp({
      ...NO_TRIAL,
      MERU_TEST_SENDER_ICONS_URL: service.url,
    });
    const gmail = await findPage(app, standIn.url);
    const page = await openGmailSettings(app);

    await expect(switchNamed(page, LABEL)).toBeDisabled();
    await expect(switchNamed(page, LABEL)).not.toBeChecked();
    await expect(
      page.getByRole("button", { name: `Meru Pro ${LABEL}`, exact: true })
    ).toBeVisible();

    await showRows(gmail);
    // Gmail moves within its page, which sets the page's check going.
    await gmail.evaluate(() => {
      location.hash = "#inbox/p2";
    });
    // The page's check has looked at the rows: the senders would be read
    // there.
    await expect.poll(() => senderHookMatched(app)).toBe(true);

    const rows = await drawn(gmail);

    expect(rows.map(({ icon, room }) => [icon, room])).toStrictEqual([
      [false, "none"],
      [false, "none"],
      [false, "none"],
    ]);
    expect(service.requests).toStrictEqual([]);
    expect(
      JSON.parse(
        await readFile(path.join(userDataDir, "settings.json"), "utf-8")
      )
    ).toMatchObject({ showSenderIcons: true });
  } finally {
    await service.close();
  }
});

test.describe("shots", () => {
  test.beforeEach(onlyWithShots);

  test("the Gmail page's Show sender icons row, on, light and dark", async ({
    launchApp,
    userDataDir,
  }) => {
    await writeSettings(userDataDir, { showSenderIcons: true });

    const app = await launchApp();
    const page = await openGmailSettings(app);

    await expect(switchNamed(page, LABEL)).toBeChecked();
    await switchNamed(page, LABEL).scrollIntoViewIfNeeded();

    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop -- one theme at a time
      await emulateTheme(app, theme);
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page.screenshot({ path: shotPath("settings-sender-icons", theme) });
    }
  });
});
