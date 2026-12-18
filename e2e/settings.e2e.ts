import { readFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication, Locator, Page } from "@playwright/test";
import { delay } from "es-toolkit";

import {
  SHELL_URL,
  clickMenuItem,
  expect,
  findPage,
  readSounds,
  test,
  writeSettings,
} from "./lib/app.ts";
import {
  confirmRemovals,
  emitSettingsFocus,
  menuEnabled,
  openSection,
  openSettings,
  scopeTab,
  seedProfiles,
} from "./lib/settings.ts";
import { THEMES, emulateTheme, onlyWithShots, shotPath } from "./lib/shots.ts";

/** How many windows are open, the main one among them. */
const windowCount = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

/** One value of `settings.json` as the app wrote it, or nothing before its first write. */
const readStoredSetting = async (userDataDir: string, key: string) => {
  let stored: Record<string, unknown> = {};

  try {
    stored = JSON.parse(
      await readFile(path.join(userDataDir, "settings.json"), "utf-8")
    ) as Record<string, unknown>;
  } catch {
    // Not written yet.
  }

  return stored[key];
};

const setSetting = (app: ElectronApplication, key: string, value: unknown) =>
  app.evaluate(
    async (_electron, change) => {
      const settings = Reflect.get(globalThis, "meruTestSettings") as {
        set: (key: string, value: unknown) => Promise<void>;
      };

      await settings.set(change.key, change.value);
    },
    { key, value }
  );

const sounds = readSounds;

/** What each notification the suite's notifier captured shows. */
const notifications = (app: ElectronApplication) =>
  app.evaluate(() =>
    (
      Reflect.get(globalThis, "meruTestNotifications") as {
        title: string;
        subtitle?: string;
        body: string;
        actions?: string[];
      }[]
    ).map(({ title, subtitle, body, actions }) => ({
      title,
      subtitle,
      body,
      actions,
    }))
  );

const pausedLines = (within: Page | Locator) =>
  within.getByText("Do Not Disturb is on.");

test("Settings… opens one Settings window, which closes and opens again", async ({
  app,
  shell,
}) => {
  await expect(shell.getByRole("banner", { name: "Title bar" })).toBeVisible();

  const page = await openSettings(app);

  await expect(
    page.getByRole("heading", { name: "Notifications" })
  ).toBeVisible();

  await clickMenuItem(app, "app.settings");

  expect(await windowCount(app)).toBe(2);

  await page.close();

  await expect.poll(() => windowCount(app)).toBe(1);

  await openSettings(app);

  expect(await windowCount(app)).toBe(2);
});

test("with Settings focused, the menu's commands on a tab are disabled, so Back leaves the front tab's page where it was, and come back once it loses focus", async ({
  app,
  standIn,
}) => {
  const gmail = await findPage(app, standIn.url);
  const later = new URL("#later", gmail.url()).href;
  const ids = ["tab.back", "tab.reload", "tab.close", "app.settings"];

  await gmail.evaluate(() => {
    history.pushState({}, "", "#later");
  });
  await expect.poll(() => menuEnabled(app, ["tab.back"])).toStrictEqual([true]);

  await openSettings(app);
  await emitSettingsFocus(app, "focus");

  await expect
    .poll(() => menuEnabled(app, ids))
    .toStrictEqual([false, false, false, true]);
  expect(gmail.url()).toBe(later);

  await emitSettingsFocus(app, "blur");

  await expect
    .poll(() => menuEnabled(app, ["tab.back", "tab.reload", "app.settings"]))
    .toStrictEqual([true, true, true]);
});

test("Ctrl+W closes the Settings window on Windows and Linux", async ({
  app,
}) => {
  test.skip(
    process.platform === "darwin",
    "macOS closes it on Cmd+W through the menu's Close Window"
  );

  const page = await openSettings(app);

  try {
    await page.keyboard.press("Control+KeyW");
  } catch {
    // The page is gone before the key comes back up; the count below is the check.
  }

  await expect.poll(() => windowCount(app)).toBe(1);
});

test("the Settings page loads and opens a menu under the strict policy with no console error", async ({
  app,
}) => {
  const page = await openSettings(app);
  const errors: string[] = [];

  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });

  // The listeners missed the first load.
  await page.reload();
  await page.getByRole("combobox", { name: "New email sound" }).click();
  await expect(page.getByRole("option", { name: "Bloom" })).toBeVisible();
  await page.keyboard.press("Escape");

  expect(errors).toStrictEqual([]);
});

test("each titled card is a group its heading names, holding its rows", async ({
  app,
}) => {
  const page = await openSettings(app);

  for (const [group, label] of [
    ["New mail", "Allow notifications"],
    ["What notifications show", "Show preview"],
    ["Unread mail", "Show unread count"],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one group after another
    await expect(
      page
        .getByRole("group", { name: group })
        .getByRole("switch", { name: label })
    ).toBeVisible();
  }

  const soundsCard = page.getByRole("group", { name: "Sounds", exact: true });
  const newMail = page.getByRole("group", { name: "New mail", exact: true });

  for (const [role, name] of [
    ["combobox", "New email sound"],
    ["combobox", "Other notifications sound"],
    ["slider", "Volume"],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one row after another
    await expect(soundsCard.getByRole(role, { name })).toBeVisible();
    // oxlint-disable-next-line no-await-in-loop -- one row after another
    await expect(newMail.getByRole(role, { name })).toHaveCount(0);
  }
});

test("a switch writes the app value, which a restart keeps", async ({
  launchApp,
  userDataDir,
}) => {
  const app = await launchApp();
  const page = await openSettings(app);
  const summary = page.getByRole("switch", { name: "Show preview" });

  await expect(summary).toBeChecked();

  await summary.click();

  await expect(summary).not.toBeChecked();
  await expect
    .poll(() => readStoredSetting(userDataDir, "notificationSummary"))
    .toBe(false);

  await app.close();

  const again = await openSettings(await launchApp());

  await expect(
    again.getByRole("switch", { name: "Show preview" })
  ).not.toBeChecked();
});

test("settings changed just before quitting hold after a relaunch", async ({
  launchApp,
  userDataDir,
}) => {
  const app = await launchApp();

  await findPage(app, SHELL_URL);

  const closed = app.waitForEvent("close");

  // The quit is asked in the same turn as the changes, before their writes
  // land; the last is written only after the ones queued ahead of it.
  await app.evaluate(({ app: electronApp }) => {
    const settings = Reflect.get(globalThis, "meruTestSettings") as {
      set: (key: string, value: unknown) => Promise<void>;
    };

    for (const key of [
      "unreadBadge",
      "notificationSender",
      "hidePromoBanner",
      "notificationSummary",
    ]) {
      void settings.set(key, false);
    }

    electronApp.quit();
  });
  await closed;

  expect(await readStoredSetting(userDataDir, "notificationSummary")).toBe(
    false
  );

  const again = await openSettings(await launchApp());

  await expect(
    again.getByRole("switch", { name: "Show preview" })
  ).not.toBeChecked();
});

test("a value set elsewhere shows in the open window", async ({ app }) => {
  const page = await openSettings(app);
  const sender = page.getByRole("switch", { name: "Show sender" });

  await expect(sender).toBeChecked();

  await setSetting(app, "notificationSender", false);

  await expect(sender).not.toBeChecked();
});

/** A switch's track's and thumb's backgrounds. */
const switchPaint = (control: Locator) =>
  control.evaluate((element) => [
    getComputedStyle(element).backgroundColor,
    getComputedStyle(element.firstElementChild ?? element).backgroundColor,
  ]);

const background = (control: Locator) =>
  control.evaluate((element) => getComputedStyle(element).backgroundColor);

test("under a contrast theme a switch on and a switch off are painted apart, and so is the current section", async ({
  app,
}) => {
  const page = await openSettings(app);
  const on = page.getByRole("switch", { name: "Allow notifications" });
  const off = page.getByRole("switch", { name: "Only important mail" });
  const sections = page.getByRole("navigation", { name: "Settings sections" });

  await expect(on).toBeChecked();
  await expect(off).not.toBeChecked();

  await page.emulateMedia({ forcedColors: "active" });

  await expect
    .poll(() =>
      page.evaluate(() => matchMedia("(forced-colors: active)").matches)
    )
    .toBe(true);
  // The palette's change starts the track's colour transition, which reads
  // Canvas at its start whatever the state; a timeline that never advances,
  // as in a window that draws no frames, fails here rather than below.
  await expect
    .poll(() =>
      Promise.all(
        [on, off, sections].map((control) =>
          control.evaluate(
            (element) => element.getAnimations({ subtree: true }).length
          )
        )
      )
    )
    .toStrictEqual([0, 0, 0]);

  // Without our rules the forced palette paints both Canvas in either state.
  const [onTrack, onThumb] = await switchPaint(on);
  const [offTrack, offThumb] = await switchPaint(off);

  expect(onTrack).not.toBe(offTrack);
  expect(onThumb).not.toBe(offThumb);
  // Every other section is clear, over the window's Canvas.
  expect(
    await background(sections.getByRole("button", { name: "Notifications" }))
  ).not.toBe(
    await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  );
});

test("Do Not Disturb from the titlebar turns the row on and pauses the rows it outranks, whose switch turns it off", async ({
  app,
  shell,
}) => {
  const page = await openSettings(app);
  const row = page.getByRole("switch", { name: "Do Not Disturb" });
  const moon = shell
    .getByRole("banner", { name: "Title bar" })
    .getByRole("button", { name: "Do Not Disturb" });

  await expect(row).not.toBeChecked();
  await expect(pausedLines(page)).toHaveCount(0);

  await moon.click();

  await expect(row).toBeChecked();
  await expect(
    page.getByText("On until you turn it off. Silences all notifications.")
  ).toBeVisible();
  // Allow notifications, Only important mail, New email sound, Quiet hours
  // and Notifications from Google apps; a verification code still sounds, so
  // its sound and Volume do not.
  await expect(pausedLines(page)).toHaveCount(5);
  await expect(
    page.getByRole("switch", { name: "Allow notifications" })
  ).toBeChecked();

  await row.click();

  await expect(moon).toHaveAttribute("aria-pressed", "false");
  await expect(pausedLines(page)).toHaveCount(0);
});

test("Do Not Disturb pauses Other notifications sound and Volume only while it holds verification codes too", async ({
  app,
}) => {
  const page = await openSettings(app);
  const newEmail = page.getByRole("combobox", { name: "New email sound" });
  const other = page.getByRole("combobox", {
    name: "Other notifications sound",
  });
  // The slider's root, a group, carries the row's descriptions.
  const volume = page.getByRole("group", { name: "Volume", exact: true });
  const paused = /Do Not Disturb is on\./u;

  await page.getByRole("switch", { name: "Do Not Disturb" }).click();

  await expect(newEmail).toHaveAccessibleDescription(paused);
  await expect(other).not.toHaveAccessibleDescription(paused);
  await expect(volume).not.toHaveAccessibleDescription(paused);

  await setSetting(app, "verificationCodesDuringDoNotDisturb", false);

  await expect(other).toHaveAccessibleDescription(paused);
  await expect(volume).toHaveAccessibleDescription(paused);
  await expect(pausedLines(page)).toHaveCount(7);
});

test("quiet hours are added, a day changed and removed, each edit writing the whole list", async ({
  app,
  userDataDir,
}) => {
  const page = await openSettings(app);
  const quietHours = () => readStoredSetting(userDataDir, "quietHours");

  await page.getByRole("button", { name: "Add", exact: true }).click();

  const window = page.getByRole("group", { name: "Quiet hours 1" });

  // Base UI's select icon holds a "▼" that the chevron drawn over it hides.
  await expect(window.getByRole("combobox", { name: "From" })).toHaveText(
    /^22:00/u
  );
  await expect
    .poll(quietHours)
    .toStrictEqual([{ start: "22:00", end: "07:00" }]);

  // A second click of a double-click would remove the window now under the
  // pointer; the change of day after it shows it removed nothing.
  await window
    .getByRole("button", { name: "Remove quiet hours 1" })
    .dispatchEvent("click", { detail: 2 });
  await window.getByRole("button", { name: "Saturday" }).click();

  await expect(
    window.getByRole("button", { name: "Saturday" })
  ).toHaveAttribute("aria-pressed", "false");
  await expect
    .poll(quietHours)
    .toStrictEqual([
      { start: "22:00", end: "07:00", days: [0, 1, 2, 3, 4, 5] },
    ]);

  await window.getByRole("button", { name: "Remove quiet hours 1" }).click();

  await expect(window).toHaveCount(0);
  await expect.poll(quietHours).toStrictEqual([]);
});

/** Seeds `state.json` with a profile per name, each with Gmail at the stand-in. */
/** The profiles' own values as `settings.json` holds them. */
const storedOverrides = (userDataDir: string) =>
  readStoredSetting(userDataDir, "profiles");

test("with one profile there is no scope switcher, and with two it offers All profiles and each profile", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const first = await launchApp();
  const one = await openSettings(first);

  await expect(one.getByRole("tablist")).toHaveCount(0);
  await expect(one.getByText(/profile/u)).toHaveCount(0);

  await first.close();
  await seedProfiles(userDataDir, standIn, ["Home", "Work"]);

  const page = await openSettings(await launchApp());

  await expect(
    page.getByRole("tablist", { name: "Scope" }).getByRole("tab")
  ).toHaveText(["All profiles", "Home", "Work"]);
  await expect(scopeTab(page, "All profiles")).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect(
    page.getByText(
      "These apply to every profile unless you change them for one."
    )
  ).toBeVisible();
});

test("in a profile's scope a switch sets the profile's own value, All profiles names it, and Reset removes it", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Home", "Work"]);

  const page = await openSettings(await launchApp());
  const sender = page.getByRole("switch", { name: "Show sender" });

  await scopeTab(page, "Work").click();
  await expect(
    page.getByText("Changes here only apply to Work.")
  ).toBeVisible();
  await expect(sender).toBeChecked();
  await sender.click();

  await expect(sender).not.toBeChecked();
  await expect
    .poll(() => storedOverrides(userDataDir))
    .toStrictEqual({ work: { notificationSender: false } });
  expect(
    await readStoredSetting(userDataDir, "notificationSender")
  ).toBeUndefined();
  await expect(
    page.getByText("Set for Work only. For all profiles, it's On.")
  ).toBeVisible();

  await scopeTab(page, "All profiles").click();
  await expect(sender).toBeChecked();
  await expect(page.getByText("Set differently for 1 profile:")).toBeVisible();
  await page.getByRole("button", { name: "Show Work" }).click();
  await expect(scopeTab(page, "Work")).toHaveAttribute("aria-selected", "true");

  await page
    .getByRole("button", { name: "Reset Show sender to All profiles" })
    .click();

  await expect(sender).toBeChecked();
  await expect.poll(() => storedOverrides(userDataDir)).toBeUndefined();
  await expect(
    page.getByRole("button", { name: /^Reset .* to All profiles$/u })
  ).toHaveCount(0);

  await scopeTab(page, "All profiles").click();
  await expect(page.getByText(/^Set differently for/u)).toHaveCount(0);
});

test("Categories to monitor, and the Unread count preference after it, say when they apply, and in a profile's scope set that profile's own choice, which All profiles names and Reset clears", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Home", "Work"]);

  const page = await openSettings(await launchApp());
  const categories = page.getByRole("combobox", {
    name: "Categories to monitor",
  });

  await expect(categories).toContainText("Primary only");
  await expect(categories).toHaveAccessibleDescription(
    "Which categories of a tabbed inbox are counted and notified. Any other inbox is counted whole."
  );

  await scopeTab(page, "Work").click();
  await expect(page.getByText("Same as All profiles.").first()).toBeVisible();
  await categories.click();
  await page.getByRole("option", { name: "All categories" }).click();

  await expect(categories).toContainText("All categories");
  await expect
    .poll(() => storedOverrides(userDataDir))
    .toStrictEqual({ work: { inboxCategories: "all" } });
  await expect(
    page.getByText("Set for Work only. For all profiles, it's Primary only.")
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Reset Categories to monitor to All profiles",
    })
  ).toBeVisible();

  await scopeTab(page, "All profiles").click();
  await expect(categories).toContainText("Primary only");
  await expect(page.getByText("Set differently for 1 profile:")).toBeVisible();
  expect(
    await readStoredSetting(userDataDir, "inboxCategories")
  ).toBeUndefined();

  // The unread count preference, the row after it, with the same marks.
  const section = page.getByRole("combobox", {
    name: "Unread count preference",
  });
  const menus = await page
    .getByRole("combobox")
    .evaluateAll((all) =>
      all.map(
        (menu) =>
          document.querySelector(
            `[id="${menu.getAttribute("aria-labelledby") ?? ""}"]`
          )?.textContent
      )
    );

  expect(menus.indexOf("Unread count preference")).toBe(
    menus.indexOf("Categories to monitor") + 1
  );
  await expect(section).toContainText("Inbox only");
  await expect(section).toHaveAccessibleDescription(
    "When Gmail shows two counts next to Inbox, as with Important first, choose which one Meru shows. Otherwise Meru shows Gmail's one count."
  );
  await section.click();
  await expect(page.getByRole("option")).toHaveText([
    "Inbox only",
    "First section only",
  ]);
  await page.keyboard.press("Escape");

  await scopeTab(page, "Home").click();
  await section.click();
  await page.getByRole("option", { name: "First section only" }).click();

  await expect(section).toContainText("First section only");
  await expect
    .poll(() => storedOverrides(userDataDir))
    .toStrictEqual({
      home: { unreadCountSection: "firstSection" },
      work: { inboxCategories: "all" },
    });
  await expect(
    page.getByText("Set for Home only. For all profiles, it's Inbox only.")
  ).toBeVisible();

  // All profiles reads the app value and names Home under the row, as it
  // names Work under Categories to monitor.
  await scopeTab(page, "All profiles").click();
  await expect(section).toContainText("Inbox only");
  await expect(page.getByText("Set differently for 1 profile:")).toHaveCount(2);
  await page.getByRole("button", { name: "Show Home" }).click();
  await expect(scopeTab(page, "Home")).toHaveAttribute("aria-selected", "true");
  await page
    .getByRole("button", {
      name: "Reset Unread count preference to All profiles",
    })
    .click();
  await expect(section).toContainText("Inbox only");
  await expect
    .poll(() => storedOverrides(userDataDir))
    .toStrictEqual({ work: { inboxCategories: "all" } });
  expect(
    await readStoredSetting(userDataDir, "unreadCountSection")
  ).toBeUndefined();
});

test("a profile's quiet hours are its own whole list, the app's left as it was", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Home", "Work"]);

  const page = await openSettings(await launchApp());

  await scopeTab(page, "Home").click();
  await page.getByRole("button", { name: "Add", exact: true }).click();

  await expect
    .poll(() => storedOverrides(userDataDir))
    .toStrictEqual({
      home: { quietHours: [{ start: "22:00", end: "07:00" }] },
    });
  expect(await readStoredSetting(userDataDir, "quietHours")).toBeUndefined();
  await expect(
    page.getByText("Set for Home only. For all profiles, it's none.")
  ).toBeVisible();
});

test("a profile's own value set elsewhere shows in the open window", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Home", "Work"]);

  const app = await launchApp();
  const page = await openSettings(app);

  await app.evaluate(async () => {
    const settings = Reflect.get(globalThis, "meruTestSettings") as {
      setOverride: (id: string, key: string, value: unknown) => Promise<void>;
    };

    await settings.setOverride("home", "notificationSound", "bloom");
  });

  await expect(page.getByText("Set differently for 1 profile:")).toBeVisible();
  await page.getByRole("button", { name: "Show Home" }).click();
  await expect(
    page.getByText("Set for Home only. For all profiles, it's Welcome.")
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "New email sound" })
  ).toHaveText(/^Bloom/u);
});

test("a profile removed in Profiles leaves the Notifications page's scopes, and with one profile left the switcher goes", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Home", "Work", "Travel"], 1);

  const app = await launchApp();
  const page = await openSettings(app);
  const sections = page.getByRole("navigation", { name: "Settings sections" });
  const remove = async (name: string) => {
    await sections.getByRole("button", { name: "Profiles" }).click();
    await page
      .getByRole("list", { name: "Profiles" })
      .getByRole("button", { name, exact: true })
      .click();
    await page.getByRole("button", { name: "Remove…" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Profiles"
    );
    await sections.getByRole("button", { name: "Notifications" }).click();
  };

  await confirmRemovals(app);
  await remove("Work");

  await expect(scopeTab(page, "Work")).toHaveCount(0);
  await expect(scopeTab(page, "Travel")).toBeVisible();

  await remove("Travel");

  await expect(page.getByRole("tablist")).toHaveCount(0);
});

test("a profile a Gmail page adds joins the scopes, the scope shown staying", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Home", "Work"]);

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);
  const page = await openSettings(app);

  await scopeTab(page, "Work").click();
  // Google's Add another account, which a profile of its own takes.
  await gmail.getByRole("link", { name: "Add another account" }).click();

  await expect(scopeTab(page, "Profile 2")).toBeVisible();
  await expect(scopeTab(page, "Work")).toHaveAttribute("aria-selected", "true");
});

test("long-named profiles fold into one menu beside All profiles, whose choice shows that profile's scope", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const names = [1, 2, 3, 4, 5, 6].map(
    (place) => `Rather long profile name ${place}`
  );
  const third = "Rather long profile name 3";

  await seedProfiles(userDataDir, standIn, names);

  const page = await openSettings(await launchApp());
  const menuTab = scopeTab(page, "Choose a profile");

  await expect(
    page.getByRole("tablist", { name: "Scope" }).getByRole("tab")
  ).toHaveText(["All profiles", "Choose a profile"]);
  // The unseen copy the fold is measured on widens nothing.
  expect(
    await page.getByRole("tabpanel").evaluate((panel) => {
      const scroller = panel.closest(".overflow-y-auto") ?? panel;

      return scroller.scrollWidth - scroller.clientWidth;
    })
  ).toBe(0);

  await menuTab.click();
  await page
    .getByRole("menu", { name: "Profiles" })
    .getByRole("menuitemradio", { name: third })
    .click();

  await expect(scopeTab(page, third)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(scopeTab(page, third)).toBeFocused();
  await expect(
    page.getByText(`Changes here only apply to ${third}.`)
  ).toBeVisible();
});

test("with two profiles Do Not Disturb holds whatever a profile sets, lives under All profiles, and dims a profile's rows too", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Home", "Work"]);

  const page = await openSettings(await launchApp());
  const offForAll = page.getByText("Do Not Disturb is on.");

  await expect(
    page.getByText(
      "Silences all notifications. You can also turn it on for a while from the moon in the title bar."
    )
  ).toBeVisible();
  await page.getByRole("switch", { name: "Do Not Disturb" }).click();
  await expect(offForAll).toHaveCount(5);

  await scopeTab(page, "Work").click();

  await expect(
    page.getByRole("switch", { name: "Do Not Disturb" })
  ).toHaveCount(0);
  await expect(
    page.getByText(
      "You set Do Not Disturb under All profiles. It applies to every profile."
    )
  ).toBeVisible();
  await expect(offForAll).toHaveCount(5);

  await page
    .getByRole("switch", { name: "Notifications from Google apps" })
    .click();
  await expect(
    page.getByText("Set for Work only. For all profiles, it's On.")
  ).toBeVisible();

  await scopeTab(page, "All profiles").click();
  await expect(
    page.getByRole("switch", { name: "Notifications from Google apps" })
  ).toBeChecked();
});

test("one profile that holds a value of its own has the switcher until its last one goes, and All profiles changes the app value alone", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Work"]);

  const app = await launchApp();
  const page = await openSettings(app);
  const sender = page.getByRole("switch", { name: "Show sender" });

  await expect(page.getByRole("tablist")).toHaveCount(0);
  await app.evaluate(async () => {
    const settings = Reflect.get(globalThis, "meruTestSettings") as {
      setOverride: (id: string, key: string, value: unknown) => Promise<void>;
    };

    await settings.setOverride("work", "notificationSender", false);
  });

  await expect(
    page.getByRole("tablist", { name: "Scope" }).getByRole("tab")
  ).toHaveText(["All profiles", "Work"]);
  await expect(page.getByText("Set differently for 1 profile:")).toBeVisible();

  await sender.click();

  await expect(sender).not.toBeChecked();
  await expect
    .poll(() => readStoredSetting(userDataDir, "notificationSender"))
    .toBe(false);
  expect(await storedOverrides(userDataDir)).toStrictEqual({
    work: { notificationSender: false },
  });

  await scopeTab(page, "Work").click();
  await page
    .getByRole("button", { name: "Reset Show sender to All profiles" })
    .click();

  await expect(page.getByRole("tablist")).toHaveCount(0);
  await expect.poll(() => storedOverrides(userDataDir)).toBeUndefined();
  await expect(page.getByText(/profile/u)).toHaveCount(0);
});

test("the volume slider writes the app volume when a drag or a key press is committed", async ({
  app,
  userDataDir,
}) => {
  const page = await openSettings(app);

  await setSetting(app, "notificationSound", "bloom");
  const volume = page.getByRole("slider", { name: "Volume" });

  await expect(volume).toHaveAttribute("aria-valuetext", "100%");

  await volume.focus();
  await page.keyboard.press("ArrowLeft");

  await expect
    .poll(() => readStoredSetting(userDataDir, "notificationSoundVolume"))
    .toBe(0.95);

  const box = await page
    .getByRole("group", { name: "Volume", exact: true })
    .boundingBox();

  if (!box) {
    throw new Error("The volume slider has no box");
  }

  const y = box.y + box.height / 2;

  await page.mouse.move(box.x + box.width - 1, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, y, { steps: 5 });
  await page.mouse.move(box.x + box.width * 0.3, y, { steps: 5 });

  await expect(volume).not.toHaveAttribute("aria-valuetext", "95%");
  expect(await readStoredSetting(userDataDir, "notificationSoundVolume")).toBe(
    0.95
  );

  await expect
    .poll(() => sounds(app))
    .toStrictEqual([{ sound: "bloom", volume: 0.95 }]);

  await page.mouse.up();

  await expect
    .poll(() => readStoredSetting(userDataDir, "notificationSoundVolume"))
    .not.toBe(0.95);

  const dragged = await readStoredSetting(
    userDataDir,
    "notificationSoundVolume"
  );

  await expect
    .poll(() => sounds(app))
    .toStrictEqual([
      { sound: "bloom", volume: 0.95 },
      { sound: "bloom", volume: dragged },
    ]);
  await expect(volume).toHaveAttribute(
    "aria-valuetext",
    `${Math.round(
      ((await readStoredSetting(
        userDataDir,
        "notificationSoundVolume"
      )) as number) * 100
    )}%`
  );
});

test("choosing one of Meru's sounds, Play sound and a volume commit each play the sound at the app's volume; System and None play nothing", async ({
  app,
  userDataDir,
}) => {
  const page = await openSettings(app);

  await setSetting(app, "notificationSoundVolume", 0.5);
  const sound = page.getByRole("combobox", { name: "New email sound" });
  const play = page.getByRole("button", { name: "Play new email sound" });
  const choose = async (name: string) => {
    await sound.click();
    await page.getByRole("option", { name, exact: true }).click();
    await expect(sound).toContainText(name);
  };

  await choose("Knock");
  await expect
    .poll(() => sounds(app))
    .toStrictEqual([{ sound: "knock", volume: 0.5 }]);

  await choose("System");
  await expect(play).toBeDisabled();
  await choose("None");
  await expect(play).toBeDisabled();
  expect(await sounds(app)).toHaveLength(1);

  await choose("Duet");
  await play.click();
  await expect
    .poll(() => sounds(app))
    .toStrictEqual([
      { sound: "knock", volume: 0.5 },
      { sound: "duet", volume: 0.5 },
      { sound: "duet", volume: 0.5 },
    ]);

  await page.getByRole("slider", { name: "Volume" }).focus();
  await page.keyboard.press("ArrowRight");

  await expect.poll(() => sounds(app)).toHaveLength(4);

  const played = await sounds(app);

  expect([
    played.at(-1),
    await readStoredSetting(userDataDir, "notificationSoundVolume"),
  ]).toStrictEqual([{ sound: "duet", volume: 0.55 }, 0.55]);

  // Held, an arrow key commits each step; only the last step is heard. A
  // held key repeats far quicker than the preview waits, which a busy machine
  // can take between three presses, so the page's clock stands still for
  // them.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");

  await expect
    .poll(() => readStoredSetting(userDataDir, "notificationSoundVolume"))
    .toBe(0.7);
  expect(await sounds(app)).toHaveLength(4);
  await page.clock.runFor(1000);
  await expect.poll(() => sounds(app)).toHaveLength(5);
  await delay(500);

  const settled = await sounds(app);

  expect([settled.length, settled.at(-1)]).toStrictEqual([
    5,
    { sound: "duet", volume: 0.7 },
  ]);
});

test("the other notifications' menu offers its own seven sounds, and choosing one and Play sound each play it at the app's volume", async ({
  app,
  userDataDir,
}) => {
  const page = await openSettings(app);

  await setSetting(app, "notificationSoundVolume", 0.6);
  const sound = page.getByRole("combobox", {
    name: "Other notifications sound",
  });

  await expect(sound).toContainText("Nod");
  await sound.click();
  await expect(page.getByRole("option")).toHaveText([
    "None",
    "System",
    "Nod",
    "Sip",
    "Breath",
    "Drop",
    "Pair",
    "Glint",
    "Hush",
  ]);
  await page.getByRole("option", { name: "Glint", exact: true }).click();
  await expect(sound).toContainText("Glint");
  await page
    .getByRole("button", { name: "Play other notifications sound" })
    .click();

  await expect
    .poll(() => sounds(app))
    .toStrictEqual([
      { sound: "glint", volume: 0.6 },
      { sound: "glint", volume: 0.6 },
    ]);
  expect(await readStoredSetting(userDataDir, "otherNotificationSound")).toBe(
    "glint"
  );
});

test("with no sound of Meru's for the app, a volume commit plays the first profile's own", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Home", "Work", "Club"]);
  await writeSettings(userDataDir, {
    notificationSound: "system",
    profiles: {
      home: { notificationSound: "none" },
      work: { notificationSound: "bloom" },
      club: { notificationSound: "duet" },
    },
  });

  const app = await launchApp();
  const page = await openSettings(app);

  await page.getByRole("slider", { name: "Volume" }).focus();
  await page.keyboard.press("ArrowLeft");

  await expect
    .poll(() => sounds(app))
    .toStrictEqual([{ sound: "bloom", volume: 0.95 }]);
});

test("Show test notification shows the stand-in as the app's settings show mail, with its sound, even in quiet hours", async ({
  app,
}) => {
  const page = await openSettings(app);

  await page.getByRole("switch", { name: "Show sender" }).click();
  await setSetting(app, "notifications", false);
  await setSetting(app, "quietHours", [{ start: "00:00", end: "00:00" }]);
  await setSetting(app, "notificationSoundVolume", 0.4);
  await setSetting(app, "notificationSound", "duet");
  await page.getByRole("button", { name: "Show test notification" }).click();

  await expect
    .poll(() => notifications(app))
    .toStrictEqual([
      {
        title: "New message",
        subtitle: undefined,
        body: "Your test notification request\nThis is what a new email notification looks like.",
        actions: undefined,
      },
    ]);
  expect(await sounds(app)).toStrictEqual([{ sound: "duet", volume: 0.4 }]);
});

test("under Do Not Disturb Show test notification is disabled, says why to the pointer, the keyboard and assistive technology, and shows nothing", async ({
  app,
}) => {
  const page = await openSettings(app);
  const errors: string[] = [];

  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });

  const button = page.getByRole("button", { name: "Show test notification" });
  const reason = "Turn off Do Not Disturb first.";

  await expect(button).toBeEnabled();
  await page.getByRole("switch", { name: "Do Not Disturb" }).click();

  await expect(button).toBeDisabled();
  await expect(button).toHaveAccessibleDescription(reason);

  const tooltip = page.getByRole("tooltip");

  await expect(tooltip).toHaveCount(0);
  await button.hover();
  await expect(tooltip).toHaveText(reason);
  await button.click({ force: true });

  await page.mouse.move(0, 0);
  await expect(tooltip).toHaveCount(0);
  await page.getByRole("button", { name: "Add", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(button).toBeFocused();
  await expect(tooltip).toHaveText(reason);
  await page.keyboard.press("Enter");

  expect([await notifications(app), errors]).toStrictEqual([[], []]);

  await page.getByRole("switch", { name: "Do Not Disturb" }).click();
  await expect(button).toBeEnabled();
});

test("in a profile's scope the test notification is that profile's, as its own settings show mail", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Home", "Work"]);
  await writeSettings(userDataDir, {
    profiles: { work: { notificationSubject: false } },
  });

  const app = await launchApp();
  const page = await openSettings(app);

  await scopeTab(page, "Work").click();
  await page.getByRole("button", { name: "Show test notification" }).click();

  const summary = "This is what a new email notification looks like.";

  await expect
    .poll(() => notifications(app))
    .toStrictEqual([
      process.platform === "darwin"
        ? {
            title: "Tim from Meru",
            subtitle: "Work",
            body: summary,
            actions: undefined,
          }
        : {
            title: "Tim from Meru",
            subtitle: undefined,
            body: `Work\n${summary}`,
            actions: undefined,
          },
    ]);
});

test("the volume is disabled while no sound of Meru's is chosen, unless a profile or the other notifications choose one, and absent from a profile's scope", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedProfiles(userDataDir, standIn, ["Home", "Work"]);

  const app = await launchApp();
  const page = await openSettings(app);
  const volume = page.getByRole("slider", { name: "Volume" });

  await setSetting(app, "notificationSound", "none");
  await expect(volume).toBeEnabled();
  await setSetting(app, "otherNotificationSound", "system");
  await expect(volume).toBeDisabled();
  await setSetting(app, "notificationSound", "system");
  await expect(volume).toBeDisabled();

  await app.evaluate(async () => {
    const settings = Reflect.get(globalThis, "meruTestSettings") as {
      setOverride: (id: string, key: string, value: unknown) => Promise<void>;
    };

    await settings.setOverride("work", "notificationSound", "knock");
  });
  await expect(volume).toBeEnabled();

  await scopeTab(page, "Work").click();
  await expect(
    page.getByRole("combobox", { name: "New email sound" })
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Other notifications sound" })
  ).toHaveCount(0);
  await expect(volume).toHaveCount(0);
});

test.describe("shots", () => {
  test.beforeEach(onlyWithShots);

  test("the Notifications page light and dark, with Do Not Disturb on, and with two windows of quiet hours", async ({
    launchApp,
    userDataDir,
  }) => {
    await writeSettings(userDataDir, {
      quietHours: [
        { start: "23:00", end: "07:00", days: [1, 2, 3, 4, 5] },
        { start: "00:00", end: "00:00", days: [0, 6] },
      ],
    });

    const app = await launchApp();
    const page = await openSettings(app);

    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop -- one theme at a time
      await emulateTheme(app, theme);
      // oxlint-disable-next-line no-await-in-loop -- one theme at a time
      await page.screenshot({
        path: shotPath("settings-notifications", theme),
      });
    }

    // The Unread mail card, below the first screen.
    await page
      .getByRole("combobox", { name: "Unread count preference" })
      .evaluate((select) => {
        select.scrollIntoView({ block: "center" });
      });

    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop -- one theme at a time
      await emulateTheme(app, theme);
      // oxlint-disable-next-line no-await-in-loop -- one theme at a time
      await page.screenshot({
        path: shotPath("settings-notifications-unread-mail", theme),
      });
    }

    await page.evaluate(() => {
      window.scrollTo(0, 0);
    });
    await emulateTheme(app, "light");
    await page.getByRole("switch", { name: "Do Not Disturb" }).click();
    await expect(pausedLines(page)).toHaveCount(5);
    // Lets the switch's transition finish.
    await delay(500);
    await page.screenshot({
      path: shotPath("settings-notifications-do-not-disturb"),
    });

    await page.getByRole("switch", { name: "Do Not Disturb" }).click();
    await expect(pausedLines(page)).toHaveCount(0);
    await page
      .getByRole("group", { name: "Quiet hours 2" })
      .evaluate((group) => {
        group.scrollIntoView({ block: "center" });
      });
    await delay(500);
    await page.screenshot({
      path: shotPath("settings-notifications-quiet-hours"),
    });
  });

  test("the scope switcher light and dark: All profiles with differing rows, a profile's scope, and the folded menu open", async ({
    launchApp,
    userDataDir,
    standIn,
  }) => {
    await seedProfiles(userDataDir, standIn, ["Home", "Work", "Travel"]);
    await writeSettings(userDataDir, {
      profiles: {
        work: {
          notificationSound: "bloom",
          notificationSender: false,
          quietHours: [{ start: "09:00", end: "17:00", days: [1, 2, 3, 4, 5] }],
          googleAppNotifications: false,
        },
        travel: { notificationSender: false },
      },
    });

    const app = await launchApp();
    const page = await openSettings(app);

    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop -- one theme at a time
      await emulateTheme(app, theme);
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await scopeTab(page, "All profiles").click();
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page
        .getByText("Set differently for 2 profiles:")
        .evaluate((line) => {
          line.scrollIntoView({ block: "center" });
        });
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page.screenshot({ path: shotPath("settings-scope-all", theme) });

      // oxlint-disable-next-line no-await-in-loop -- one after another
      await scopeTab(page, "Work").click();
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page
        .getByText("Set for Work only. For all profiles, it's Welcome.")
        .evaluate((line) => {
          line.scrollIntoView({ block: "center" });
        });
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page.screenshot({
        path: shotPath("settings-scope-profile", theme),
      });

      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page
        .getByRole("switch", { name: "Notifications from Google apps" })
        .evaluate((control) => {
          control.scrollIntoView({ block: "center" });
        });
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page.screenshot({
        path: shotPath("settings-scope-profile-google-apps", theme),
      });
    }

    await app.close();
    await seedProfiles(
      userDataDir,
      standIn,
      [1, 2, 3, 4, 5, 6].map((place) => `Rather long profile name ${place}`)
    );
    await writeSettings(userDataDir, {
      profiles: {
        "rather-long-profile-name-2": { notificationSender: false },
        "rather-long-profile-name-5": {
          notificationSender: false,
          unreadBadge: false,
        },
      },
    });

    const folded = await launchApp();
    const menuPage = await openSettings(folded);

    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop -- one theme at a time
      await emulateTheme(folded, theme);
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await scopeTab(menuPage, "Choose a profile").click();
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await expect(
        menuPage.getByRole("menu", { name: "Profiles" })
      ).toBeVisible();
      // Lets the menu's opening animation finish.
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await delay(500);
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await menuPage.screenshot({
        path: shotPath("settings-scope-menu", theme),
      });
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await menuPage.keyboard.press("Escape");
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await expect(menuPage.getByRole("menu")).toHaveCount(0);
    }
  });

  test("the Sounds card with Volume and Play sound, Test notification, and one profile that holds a value of its own, light and dark", async ({
    launchApp,
    userDataDir,
    standIn,
  }) => {
    await seedProfiles(userDataDir, standIn, ["Work"]);
    await writeSettings(userDataDir, {
      notificationSound: "bloom",
      notificationSoundVolume: 0.6,
    });

    const app = await launchApp();
    const page = await openSettings(app);

    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop -- one theme at a time
      await emulateTheme(app, theme);
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page.getByText("Volume").evaluate((label) => {
        label.scrollIntoView({ block: "center" });
      });
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page.screenshot({ path: shotPath("settings-sounds", theme) });
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page
        .getByRole("button", { name: "Show test notification" })
        .evaluate((button) => {
          button.scrollIntoView({ block: "center" });
        });
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page.screenshot({
        path: shotPath("settings-test-notification", theme),
      });
    }

    await app.evaluate(async () => {
      const settings = Reflect.get(globalThis, "meruTestSettings") as {
        setOverride: (id: string, key: string, value: unknown) => Promise<void>;
      };

      await settings.setOverride("work", "notificationSound", "knock");
    });

    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop -- one theme at a time
      await emulateTheme(app, theme);
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await scopeTab(page, "All profiles").click();
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page.getByRole("tablist", { name: "Scope" }).evaluate((tabs) => {
        // To the top of the page, which scrolls in its own box.
        for (let box = tabs.parentElement; box; box = box.parentElement) {
          box.scrollTop = 0;
        }
      });
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await expect(
        page.getByText("Set differently for 1 profile:")
      ).toBeVisible();
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page.screenshot({ path: shotPath("settings-scope-lone", theme) });
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await scopeTab(page, "Work").click();
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page
        .getByText("Set for Work only. For all profiles, it's Bloom.")
        .evaluate((line) => {
          line.scrollIntoView({ block: "center" });
        });
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page.screenshot({
        path: shotPath("settings-scope-lone-profile", theme),
      });
    }

    await scopeTab(page, "All profiles").click();
    await page.getByRole("switch", { name: "Do Not Disturb" }).click();

    const button = page.getByRole("button", { name: "Show test notification" });

    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop -- one theme at a time
      await emulateTheme(app, theme);
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await button.evaluate((element) => {
        element.scrollIntoView({ block: "center" });
      });
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await button.hover();
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await expect(page.getByRole("tooltip")).toBeVisible();
      // Lets the tooltip's opening animation finish.
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await delay(500);
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page.screenshot({
        path: shotPath("settings-test-notification-blocked", theme),
      });
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await page.mouse.move(0, 0);
    }
  });

  test("the Gmail page's Advanced group, light and dark", async ({ app }) => {
    const page = await openSettings(app);

    await openSection(page, "Gmail");

    const group = page.getByRole("group", { name: "Advanced" });

    await group.evaluate((element) => {
      element.scrollIntoView({ block: "center" });
    });

    for (const theme of THEMES) {
      // oxlint-disable-next-line no-await-in-loop -- one theme at a time
      await emulateTheme(app, theme);
      // oxlint-disable-next-line no-await-in-loop -- one theme at a time
      await page.screenshot({
        path: shotPath("settings-gmail-advanced", theme),
      });
    }
  });
});
