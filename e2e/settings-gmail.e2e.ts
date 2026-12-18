import { access, chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication, Page } from "@playwright/test";

import { DAY } from "#core/entitlement.ts";

import {
  NO_TRIAL,
  expect,
  findPage,
  readState,
  readViews,
  test,
  writeSettings,
} from "./lib/app.ts";
import {
  emitSettingsFocus,
  openSection,
  openSettings,
  seedProfiles,
  switchNamed,
} from "./lib/settings.ts";
import { THEMES, emulateTheme, onlyWithShots, shotPath } from "./lib/shots.ts";
import { GMAIL_PARTS } from "./lib/stand-in.ts";

/** `settings.json` as the app wrote it, or nothing before its first write. */
const readStored = async (userDataDir: string) => {
  try {
    return JSON.parse(
      await readFile(path.join(userDataDir, "settings.json"), "utf-8")
    ) as Record<string, unknown>;
  } catch {
    return {};
  }
};

const storedValue = async (userDataDir: string, key: string) => {
  const stored = await readStored(userDataDir);

  return stored[key];
};

/** Each switch of the page by its label, with the key it shows, in the page's order. */
const SWITCHES = [
  ["Hide promotions", "hidePromoBanner"],
  ["Hide Upgrade button", "hideUpgradeButton"],
  ["Hide out-of-office banner", "hideOutOfOfficeBanner"],
  ["Hide inbox footer", "hideInboxFooter"],
  ["Extend Gmail's dark theme", "extendDarkTheme"],
  ["Show sender icons", "showSenderIcons"],
  ["Newest message first", "reverseConversation"],
  ["Show attachments first", "moveAttachmentsToTop"],
  ["Show trimmed content", "showTrimmedContent"],
  ["Load clipped messages", "loadClippedMessages"],
  ["Compose in a new window", "openComposeInNewWindow"],
  ["Reply and forward in a floating window", "replyForwardInPopOut"],
  ["Close compose window after sending", "closeComposeWindowAfterSend"],
  ["Find verification codes", "verificationCodes"],
  ["Show during Do Not Disturb", "verificationCodesDuringDoNotDisturb"],
] as const;

const CODES_OFF = "Turn on Find verification codes first.";

const copyMode = (page: Page) =>
  page.getByRole("combobox", { name: "Copy code" });

const afterCopy = (page: Page) =>
  page.getByRole("combobox", { name: "After copying" });

const openGmail = async (page: Page) => {
  await openSection(page, "Gmail");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Gmail");
};

test("opens from the sidebar, and Back returns to the page before", async ({
  app,
}) => {
  const page = await openSettings(app);
  const sections = page.getByRole("navigation", { name: "Settings sections" });

  await openGmail(page);
  await expect(page.getByRole("tablist")).toHaveCount(0);
  await expect(page.getByRole("main").getByText(/profile/iu)).toHaveCount(0);

  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Notifications"
  );

  await sections.getByRole("button", { name: "Gmail" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Gmail");
});

test("each card is a group its heading names, holding its rows", async ({
  app,
}) => {
  const page = await openSettings(app);

  await openGmail(page);

  for (const [group, label] of [
    ["Gmail appearance", "Hide promotions"],
    ["Conversations", "Show trimmed content"],
    ["Compose", "Close compose window after sending"],
    ["Verification codes", "Show during Do Not Disturb"],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one group after another
    await expect(
      page
        .getByRole("group", { name: group })
        .getByRole("switch", { name: label })
    ).toBeVisible();
  }

  await expect(
    page.getByRole("group", { name: "Gmail appearance" })
  ).toHaveAccessibleDescription(
    "These change how Gmail looks in Meru. Your Gmail settings stay the same."
  );
  await expect(
    page.getByRole("switch", { name: "Close compose window after sending" })
  ).toHaveAccessibleDescription(
    "Compose windows close after you send. You can still undo."
  );
  await expect(
    page
      .getByRole("group", { name: "Compose" })
      .getByRole("switch", { name: "Reply and forward in a floating window" })
  ).toHaveAccessibleDescription(
    "Opens replies and forwards at the bottom of Gmail, like a new email, instead of below the conversation."
  );
  // First in its card; the keyboard's order below holds the rest.
  await expect(
    page.getByRole("group", { name: "Compose" }).getByRole("switch").first()
  ).toHaveAccessibleName("Compose in a new window");
  await expect(
    page.getByRole("switch", { name: "Compose in a new window" })
  ).toHaveAccessibleDescription(
    "Opens new emails in a separate window instead of at the bottom of Gmail."
  );
});

test("on the free version Compose in a new window is a Pro row, disabled and off whatever is stored, the stored value kept", async ({
  launchApp,
  userDataDir,
}) => {
  const label = "Compose in a new window";

  await writeSettings(userDataDir, { openComposeInNewWindow: true });
  // A trial the entitlement's stand-in remembers as ended.
  await writeFile(
    path.join(userDataDir, "entitlement-stub.json"),
    JSON.stringify({ trialStartedAt: Date.now() - 15 * DAY, licenses: {} })
  );

  const app = await launchApp(NO_TRIAL);
  const page = await openSettings(app);

  await openGmail(page);
  await expect(switchNamed(page, label)).toBeDisabled();
  await expect(switchNamed(page, label)).not.toBeChecked();
  await expect(
    page.getByRole("button", { name: `Meru Pro ${label}`, exact: true })
  ).toBeVisible();
  expect(await storedValue(userDataDir, "openComposeInNewWindow")).toBe(true);
});

test("each switch shows the stored value and writes the one it is turned to", async ({
  launchApp,
  userDataDir,
}) => {
  await writeSettings(userDataDir, {
    hidePromoBanner: true,
    reverseConversation: true,
  });

  const app = await launchApp();
  const page = await openSettings(app);
  const stored = {
    hidePromoBanner: true,
    hideUpgradeButton: false,
    hideOutOfOfficeBanner: false,
    hideInboxFooter: false,
    extendDarkTheme: false,
    showSenderIcons: false,
    reverseConversation: true,
    moveAttachmentsToTop: false,
    showTrimmedContent: false,
    loadClippedMessages: false,
    openComposeInNewWindow: false,
    replyForwardInPopOut: false,
    closeComposeWindowAfterSend: false,
    verificationCodes: true,
    verificationCodesDuringDoNotDisturb: true,
  };

  await openGmail(page);

  for (const [label, key] of SWITCHES) {
    // oxlint-disable-next-line no-await-in-loop -- one row after another
    await expect(switchNamed(page, label)).toBeChecked({
      checked: stored[key],
    });
  }

  // Find verification codes last, since the rows under it are disabled once it is off.
  const codesLast = SWITCHES.toSorted(
    ([, a], [, b]) =>
      Number(a === "verificationCodes") - Number(b === "verificationCodes")
  );

  for (const [label] of codesLast) {
    // oxlint-disable-next-line no-await-in-loop -- one write after another
    await switchNamed(page, label).click();
  }

  await expect
    .poll(async () => {
      const written = await readStored(userDataDir);

      return Object.fromEntries(SWITCHES.map(([, key]) => [key, written[key]]));
    })
    .toStrictEqual(
      Object.fromEntries(SWITCHES.map(([, key]) => [key, !stored[key]]))
    );
});

test("on a fresh profile the five Gmail appearance switches are off, and a hide switched on hides Gmail's promotions while the page stays loaded, and off shows them again", async ({
  app,
  standIn,
}) => {
  const view = await findPage(app, standIn.url);
  const promo = view.getByText(GMAIL_PARTS.promo);

  await expect(promo).toBeVisible();
  await view.evaluate(() => {
    Reflect.set(window, "keptAcrossSettings", true);
  });

  const page = await openSettings(app);

  await openGmail(page);

  for (const [label] of SWITCHES.slice(0, 5)) {
    // oxlint-disable-next-line no-await-in-loop -- one row after another
    await expect(switchNamed(page, label)).not.toBeChecked();
  }

  await switchNamed(page, "Hide promotions").click();
  await expect(promo).toBeHidden();
  await switchNamed(page, "Hide promotions").click();
  await expect(promo).toBeVisible();
  expect(
    await view.evaluate(() => Reflect.get(window, "keptAcrossSettings"))
  ).toBe(true);
});

test("Copy code shows the stored mode and writes the one chosen", async ({
  app,
  userDataDir,
}) => {
  const page = await openSettings(app);

  await openGmail(page);
  await expect(copyMode(page)).toContainText("When you click Copy");
  await copyMode(page).click();
  await page.getByRole("option", { name: "As soon as it arrives" }).click();

  await expect(copyMode(page)).toContainText("As soon as it arrives");
  await expect
    .poll(() => storedValue(userDataDir, "verificationCodeCopyMode"))
    .toBe("immediately");
});

test("After copying reads a file's earlier Move to Trash switch, and writes its own choice alone, the earlier switch left as found", async ({
  launchApp,
  userDataDir,
}) => {
  await writeSettings(userDataDir, {
    verificationCodeMarkRead: true,
    verificationCodeTrash: true,
  });

  const app = await launchApp();
  const page = await openSettings(app);

  await openGmail(page);
  await expect(afterCopy(page)).toContainText("Move to Trash");
  await expect(afterCopy(page)).toHaveAccessibleDescription(
    "Meru can occasionally mistake a regular email for one with a code."
  );
  await afterCopy(page).click();
  await expect(page.getByRole("option")).toHaveText([
    "Do nothing",
    "Mark as read",
    "Move to Trash",
  ]);
  await page.getByRole("option", { name: "Do nothing" }).click();

  await expect(afterCopy(page)).toContainText("Do nothing");
  await expect
    .poll(() => storedValue(userDataDir, "verificationCodeAfterCopy"))
    .toBe("nothing");
  expect(await readStored(userDataDir)).toMatchObject({
    verificationCodeMarkRead: true,
    verificationCodeTrash: true,
  });
});

test("After copying is Do nothing on a fresh profile", async ({ app }) => {
  const page = await openSettings(app);

  await openGmail(page);
  await expect(afterCopy(page)).toContainText("Do nothing");
});

test("with codes off the three rows under it are disabled and say why, and come back with their values", async ({
  launchApp,
  userDataDir,
}) => {
  await writeSettings(userDataDir, {
    verificationCodesDuringDoNotDisturb: false,
    verificationCodeCopyMode: "immediately",
    verificationCodeAfterCopy: "markRead",
  });

  const app = await launchApp();
  const page = await openSettings(app);
  const duringDoNotDisturb = switchNamed(page, "Show during Do Not Disturb");

  await openGmail(page);
  await switchNamed(page, "Find verification codes").click();

  for (const control of [duringDoNotDisturb, copyMode(page), afterCopy(page)]) {
    // oxlint-disable-next-line no-await-in-loop -- one row after another
    await expect(control).toBeDisabled();
    // oxlint-disable-next-line no-await-in-loop -- one row after another
    await expect(control).toHaveAccessibleDescription(CODES_OFF);
  }

  await expect
    .poll(() => storedValue(userDataDir, "verificationCodes"))
    .toBe(false);

  await switchNamed(page, "Find verification codes").click();

  await expect(copyMode(page)).toBeEnabled();
  await expect(copyMode(page)).toContainText("As soon as it arrives");
  await expect(duringDoNotDisturb).toBeEnabled();
  await expect(duringDoNotDisturb).not.toBeChecked();
  await expect(duringDoNotDisturb).toHaveAccessibleDescription(
    "Shows codes even when Do Not Disturb or quiet hours are on."
  );
  await expect(afterCopy(page)).toBeEnabled();
  await expect(afterCopy(page)).toContainText("Mark as read");
  expect(await readStored(userDataDir)).toMatchObject({
    verificationCodes: true,
    verificationCodesDuringDoNotDisturb: false,
    verificationCodeCopyMode: "immediately",
    verificationCodeAfterCopy: "markRead",
  });
});

const USER_STYLES_DESCRIPTION =
  "Add your own CSS to change how Gmail looks. Changes show the next time Gmail loads.";

const userStylesFile = (userDataDir: string) =>
  path.join(userDataDir, "gmail-user-styles.css");

/** The user styles row's one button, which opens its menu. */
const edit = (page: Page) =>
  page.getByRole("button", { name: "Edit", exact: true });

/** Chooses an item from Edit's menu, which closes it. */
const chooseFromEdit = async (
  page: Page,
  item: "Open in editor" | "Show in folder"
) => {
  await edit(page).click();
  await page.getByRole("menuitem", { name: item }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
};

/** What the suite's path opener would have opened and shown. */
const capturedPaths = (app: ElectronApplication) =>
  app.evaluate(
    () =>
      Reflect.get(globalThis, "meruTestPathOpener") as {
        opened: string[];
        revealed: string[];
      }
  );

/** The profile `state.json` holds selected, and the sessions of the views shown. */
const selection = async (app: ElectronApplication, userDataDir: string) => {
  const { selectedProfileId } = await readState<{
    selectedProfileId: string;
  }>(userDataDir);
  const { views } = await readViews(app);

  return {
    stored: selectedProfileId,
    shown: views.filter((view) => view.visible).map((view) => view.partition),
  };
};

test("User styles sits alone in a last group, Advanced, and its buttons create the file empty, then open and show it, leaving the main window's profile as it was", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const file = userStylesFile(userDataDir);

  await seedProfiles(userDataDir, standIn, ["Work", "Home"], 1);

  const app = await launchApp();
  const page = await openSettings(app);

  await openGmail(page);

  // Each card's legend, which names its group, in the page's order.
  const legends = await page
    .getByRole("main")
    .evaluate((main) =>
      [...main.querySelectorAll("legend")].map((legend) => legend.textContent)
    );

  expect(legends.slice(-2)).toStrictEqual(["Verification codes", "Advanced"]);
  await expect(
    page.getByRole("group", { name: "Advanced" }).getByRole("button")
  ).toHaveText(["Edit"]);
  await expect(page.getByText("User styles", { exact: true })).toBeVisible();
  await expect(edit(page)).toHaveAccessibleDescription(USER_STYLES_DESCRIPTION);
  await edit(page).click();
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText([
    "Open in editor",
    "Show in folder",
  ]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(edit(page)).toBeFocused();
  await expect(access(file)).rejects.toMatchObject({ code: "ENOENT" });

  await chooseFromEdit(page, "Open in editor");
  await expect
    .poll(() => capturedPaths(app))
    .toStrictEqual({
      opened: [file],
      revealed: [],
    });
  await expect(readFile(file, "utf-8")).resolves.toBe("");

  await writeFile(file, "a { color: red }");
  await chooseFromEdit(page, "Show in folder");
  await chooseFromEdit(page, "Show in folder");
  await expect
    .poll(() => capturedPaths(app))
    .toStrictEqual({
      opened: [file],
      revealed: [file, file],
    });
  await expect(readFile(file, "utf-8")).resolves.toBe("a { color: red }");
  await expect(page.getByRole("alert")).toHaveCount(0);
  // Polled for a while, not read once, so a selection saved late still fails.
  const seen: unknown[] = [];

  await expect
    .poll(
      async () => {
        seen.push(await selection(app, userDataDir));

        return seen.length;
      },
      { intervals: [100] }
    )
    .toBeGreaterThanOrEqual(10);
  expect(new Set(seen.map((each) => JSON.stringify(each)))).toStrictEqual(
    new Set([JSON.stringify({ stored: "home", shown: ["persist:home"] })])
  );
});

test("User styles warns of a file over 256 KB once Settings comes forward, and tells a file it cannot read", async ({
  app,
  userDataDir,
}) => {
  const file = userStylesFile(userDataDir);
  const page = await openSettings(app);
  const warning = "This file is over 256 KB, which can slow Gmail down.";

  await openGmail(page);
  await writeFile(file, "a".repeat(300 * 1024));
  await emitSettingsFocus(app, "blur");
  await emitSettingsFocus(app, "focus");
  await expect(edit(page)).toHaveAccessibleDescription(
    `${USER_STYLES_DESCRIPTION} ${warning}`
  );

  await writeFile(file, "a".repeat(256 * 1024));
  await emitSettingsFocus(app, "blur");
  await emitSettingsFocus(app, "focus");
  await expect(edit(page)).toHaveAccessibleDescription(USER_STYLES_DESCRIPTION);

  // Windows' file modes take no read permission away.
  if (process.platform !== "win32") {
    await chmod(file, 0o000);
    await emitSettingsFocus(app, "blur");
    await emitSettingsFocus(app, "focus");
    await expect(edit(page)).toHaveAccessibleDescription(
      `${USER_STYLES_DESCRIPTION} Meru can't read this file.`
    );

    await chooseFromEdit(page, "Open in editor");
    await expect(page.getByRole("alert")).toHaveText("Couldn't open the file.");
    await chmod(file, 0o600);
  }

  await expect.poll(() => capturedPaths(app)).toMatchObject({ opened: [] });
});

test("User styles opens no folder in the file's place, says it couldn't open the file until the page is left, and still shows it", async ({
  app,
  userDataDir,
}) => {
  const file = userStylesFile(userDataDir);

  await mkdir(file);

  const page = await openSettings(app);
  const error = "Couldn't open the file.";

  await openGmail(page);
  await chooseFromEdit(page, "Open in editor");
  await expect(page.getByRole("alert")).toHaveText(error);
  await expect(edit(page)).toHaveAccessibleDescription(
    `${USER_STYLES_DESCRIPTION} Meru can't read this file. ${error}`
  );

  await openSection(page, "General");
  await openGmail(page);
  await expect(page.getByRole("alert")).toHaveCount(0);

  await chooseFromEdit(page, "Show in folder");
  await expect
    .poll(() => capturedPaths(app))
    .toStrictEqual({
      opened: [],
      revealed: [file],
    });
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("on the free version User styles is a Pro row, disabled, creating nothing, and a license enables it at once", async ({
  launchApp,
  userDataDir,
}) => {
  const file = userStylesFile(userDataDir);

  // A trial the entitlement's stand-in remembers as ended.
  await writeFile(
    path.join(userDataDir, "entitlement-stub.json"),
    JSON.stringify({ trialStartedAt: Date.now() - 15 * DAY, licenses: {} })
  );

  const app = await launchApp(NO_TRIAL);
  const page = await openSettings(app);

  await openGmail(page);
  await expect(edit(page)).toBeDisabled();
  await expect(edit(page)).toHaveAccessibleDescription(USER_STYLES_DESCRIPTION);
  await expect(
    page.getByRole("button", { name: "Meru Pro User styles", exact: true })
  ).toBeVisible();

  // Pressed past the disabled state, as a click that lands anyway would be.
  await edit(page).click({ force: true });
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(access(file)).rejects.toMatchObject({ code: "ENOENT" });

  await openSection(page, "Meru Pro");
  await page.getByRole("button", { name: "Enter license key…" }).click();
  await page
    .getByRole("textbox", { name: "License key" })
    .fill("MERU-TEST-AAAA-BBBB-CCCC-7Q2K");
  await page.getByRole("button", { name: "Activate" }).click();
  await expect(
    page.getByRole("button", { name: "Change license key" })
  ).toBeVisible();

  await openGmail(page);
  await expect(edit(page)).toBeEnabled();

  await writeFile(file, "a".repeat(300 * 1024));
  await emitSettingsFocus(app, "blur");
  await emitSettingsFocus(app, "focus");
  await expect(edit(page)).toHaveAccessibleDescription(
    `${USER_STYLES_DESCRIPTION} This file is over 256 KB, which can slow Gmail down.`
  );
  await expect
    .poll(() => capturedPaths(app))
    .toStrictEqual({
      opened: [],
      revealed: [],
    });
});

test("the keyboard reaches every control in the page's order", async ({
  app,
}) => {
  const page = await openSettings(app);
  const order = [
    ...SWITCHES.map(([label]) => switchNamed(page, label)),
    copyMode(page),
    afterCopy(page),
    edit(page),
  ];

  await openGmail(page);

  const first = switchNamed(page, "Hide promotions");

  await first.focus();
  await expect(first).toBeFocused();

  for (const control of order.slice(1)) {
    // oxlint-disable-next-line no-await-in-loop -- one key after another
    await page.keyboard.press("Tab");
    // oxlint-disable-next-line no-await-in-loop -- one key after another
    await expect(control).toBeFocused();
  }
});

test.describe("shots", () => {
  test.beforeEach(onlyWithShots);

  test("the page's top and bottom, and codes off, light and dark", async ({
    app,
  }) => {
    const page = await openSettings(app);
    const shoot = async (surface: string) => {
      for (const theme of THEMES) {
        // oxlint-disable-next-line no-await-in-loop -- one theme at a time
        await emulateTheme(app, theme);
        // oxlint-disable-next-line no-await-in-loop -- one after another
        await page.screenshot({ path: shotPath(surface, theme) });
      }
    };

    await openGmail(page);
    await shoot("settings-gmail");

    await page.getByRole("group", { name: "Compose" }).evaluate((group) => {
      group.scrollIntoView({ block: "center" });
    });
    await shoot("settings-gmail-compose");

    await afterCopy(page).scrollIntoViewIfNeeded();
    await shoot("settings-gmail-bottom");

    await edit(page).click();
    await expect(page.getByRole("menu")).toBeVisible();
    await shoot("settings-gmail-user-styles-menu");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    await switchNamed(page, "Find verification codes").click();
    await expect(copyMode(page)).toBeDisabled();
    await shoot("settings-gmail-codes-off");
  });
});
