import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication, Page } from "@playwright/test";

import { DAY } from "#core/entitlement.ts";

import {
  NO_TRIAL,
  expect,
  findOverlayDocument,
  findPage,
  test,
  writeSettings,
  writeState,
} from "./lib/app.ts";
import { openSection, openSettings, switchNamed } from "./lib/settings.ts";
import {
  THEMES,
  emulateTheme,
  onlyWithShots,
  shootWindow,
  shotPath,
} from "./lib/shots.ts";
import type { StandIn, StandInMail } from "./lib/stand-in.ts";
import { signIn } from "./lib/stand-in.ts";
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

type Rows = readonly (readonly [string, readonly string[]])[];

const showRows = (gmail: Page, shown: Rows = ROWS) =>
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
  }, shown);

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
    // Each domain once, b.example in lower case, carrying no cookie of the
    // profile's.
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

    // A domain asked for once every answer so far has set the service's
    // cookie: a session that kept cookies would send it now.
    await showRows(gmail, [...ROWS, ["dee", ["dee@d.example"]]]);
    await gmail.evaluate(() => {
      location.hash = "#inbox/p2";
    });
    await expect
      .poll(() => service.requests.map(({ domain }) => domain))
      .toContain("d.example");
    expect(service.requests.slice(3)).toStrictEqual([
      {
        domain: "d.example",
        size: "32",
        cookie: undefined,
        referer: undefined,
      },
    ]);

    await showRows(gmail);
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

const mail = (
  id: string,
  senderName: string,
  senderAddress: string,
  issued: string
): StandInMail => ({
  id,
  subject: `Subject ${id}`,
  summary: `Summary ${id}`,
  senderName,
  senderAddress,
  issued,
});

const INBOX_MAIL = {
  "persist:p0": [
    mail("a1", "Ada", "ada@A.Example", "2026-11-17T10:00:00Z"),
    mail("a2", "Bea", "bea@b.example", "2026-11-17T08:00:00Z"),
  ],
  "persist:p1": [mail("b1", "Cy", "cy@c.example", "2026-11-17T09:00:00Z")],
};

/**
 * Home and Work signed in with mail from three domains, the unified inbox
 * open over the page.
 */
const openUnifiedInbox = async (
  launchApp: (env?: Record<string, string>) => Promise<ElectronApplication>,
  userDataDir: string,
  standIn: StandIn,
  serviceUrl: string
) => {
  await writeState(userDataDir, {
    profiles: [
      { id: "p0", name: "Home" },
      { id: "p1", name: "Work" },
    ],
    selectedProfileId: "p0",
  });
  await writeSettings(userDataDir, { showSenderIcons: true });

  for (const [partition, list] of Object.entries(INBOX_MAIL)) {
    standIn.setFeed(partition, { unreadCount: list.length, mail: list });
  }

  const app = await launchApp({ MERU_TEST_SENDER_ICONS_URL: serviceUrl });
  const shell = await findPage(app, "meru-app:");

  await findPage(app, standIn.url);
  await signIn(app, standIn, "p0");
  await signIn(app, standIn, "p1");
  // Waking polls every profile at once.
  await app.evaluate(({ powerMonitor }) => {
    powerMonitor.emit("resume");
  });
  await expect(
    shell
      .getByRole("group", { name: "Profiles" })
      .getByRole("button", { name: /^Work/u })
  ).toHaveAccessibleName("Work, 1 unread message");

  const overlay = await findOverlayDocument(app);

  await shell
    .getByRole("button", { name: "Unified inbox", exact: true })
    .click();
  await expect(
    overlay.getByRole("grid", { name: "Unread messages" }).getByRole("row")
  ).toHaveCount(3);

  return { app, shell, overlay };
};

/** Each row's sender as the inbox draws it: its icon, and where its name starts. */
const inboxSenders = (overlay: Page) =>
  overlay.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLTableRowElement>(
        '[role="grid"] tbody tr'
      ),
    ].map((row) => {
      const cell = row.cells[1] as HTMLTableCellElement;
      const name = document.createRange();

      name.selectNodeContents(cell.lastElementChild?.lastElementChild ?? cell);

      return {
        sender: cell.textContent,
        icon:
          cell.querySelector("img")?.src.startsWith("data:image/png;base64,") ??
          false,
        nameAt: Math.round(name.getBoundingClientRect().left),
      };
    })
  );

test("on, each row of the unified inbox shows its sender's icon before the name, a row without one keeps the name in line, and each domain is fetched once with no cookie", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const service = await startIconService(ICONS);

  try {
    const { overlay } = await openUnifiedInbox(
      launchApp,
      userDataDir,
      standIn,
      service.url
    );

    await expect
      .poll(() => inboxSenders(overlay))
      .toMatchObject([
        { sender: "Ada", icon: true },
        { sender: "Cy", icon: false },
        { sender: "Bea", icon: true },
      ]);

    const rows = await inboxSenders(overlay);

    expect(new Set(rows.map(({ nameAt }) => nameAt)).size).toBe(1);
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
  } finally {
    await service.close();
  }
});

test.describe("shots", () => {
  test.beforeEach(onlyWithShots);

  test("the unified inbox with sender icons, light and dark", async ({
    launchApp,
    userDataDir,
    standIn,
  }) => {
    const service = await startIconService(ICONS);

    try {
      const { app, shell, overlay } = await openUnifiedInbox(
        launchApp,
        userDataDir,
        standIn,
        service.url
      );

      await expect
        .poll(async () => {
          const rows = await inboxSenders(overlay);

          return rows.filter(({ icon }) => icon);
        })
        .toHaveLength(2);
      // Away from the rows, so none shows its actions.
      await overlay.mouse.move(4, 4);

      for (const theme of THEMES) {
        // oxlint-disable-next-line no-await-in-loop -- one theme at a time
        await emulateTheme(app, theme);
        // oxlint-disable-next-line no-await-in-loop -- one after another
        await shootWindow(app, shell, shotPath("inbox-sender-icons", theme));
      }
    } finally {
      await service.close();
    }
  });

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
