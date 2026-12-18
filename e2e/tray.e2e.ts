import { writeFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication, Page } from "@playwright/test";

import { DEV_IDENTITY } from "#core/app-identity.ts";
import { DAY } from "#core/entitlement.ts";

import {
  NO_TRIAL,
  expect,
  findPage,
  readState,
  shownViews,
  test,
  writeSettings,
  writeState,
} from "./lib/app.ts";
import type { StandIn } from "./lib/stand-in.ts";
import { CALENDAR_TITLE, STAND_IN_TITLE, signIn } from "./lib/stand-in.ts";

const { productName } = DEV_IDENTITY;

/** Home, selected, and Work, whose Calendar tab is selected. */
const seed = async (
  userDataDir: string,
  standIn: StandIn,
  settings: Record<string, unknown>
) => {
  await writeState(userDataDir, {
    profiles: [
      { id: "p0", name: "Home" },
      {
        id: "p1",
        name: "Work",
        tabs: [
          {
            id: "gmail",
            app: "gmail",
            url: standIn.url,
            title: STAND_IN_TITLE,
          },
          {
            id: "calendar",
            app: "calendar",
            url: standIn.calendarUrl,
            title: CALENDAR_TITLE,
          },
        ],
        selectedTabId: "calendar",
      },
    ],
    selectedProfileId: "p0",
  });
  await writeSettings(userDataDir, settings);
};

interface TrayState {
  image: string;
  title: string;
  /** Item labels, a separator as "-". */
  menu: string[];
  /** Its checkbox item, Do Not Disturb. */
  checkbox: { label: string; checked: boolean; enabled: boolean } | undefined;
}

/**
 * The captured tray, its menu as a click would open it: the icon's own on
 * Linux, popped up by a right click elsewhere.
 */
const readTray = (app: ElectronApplication) =>
  app.evaluate((): TrayState | undefined => {
    const tray = Reflect.get(globalThis, "meruTestTray") as
      | {
          image: string;
          title: string;
          menu: {
            kind: string;
            label?: string;
            checked?: boolean;
            enabled?: boolean;
          }[];
          rightClick: () => void;
        }
      | undefined;

    if (!tray) {
      return undefined;
    }

    if (process.platform !== "linux") {
      tray.rightClick();
    }

    const checkbox = tray.menu.find((item) => item.kind === "checkbox");

    return {
      image: tray.image,
      title: tray.title,
      menu: tray.menu.map((item) => item.label ?? "-"),
      checkbox: checkbox && {
        label: checkbox.label ?? "",
        checked: checkbox.checked ?? false,
        enabled: checkbox.enabled ?? false,
      },
    };
  });

const UNCHECKED = { label: "Do Not Disturb", checked: false, enabled: true };

const readTrayMenu = async (app: ElectronApplication) => {
  const tray = await readTray(app);

  return tray?.menu;
};

/** Clicks the item after the call returns, since it may quit the app. */
const clickTrayItem = (app: ElectronApplication, label: string) =>
  app.evaluate((_electron, itemLabel) => {
    const tray = Reflect.get(globalThis, "meruTestTray") as {
      rightClick: () => void;
      clickItem: (label: string) => void;
    };

    if (process.platform !== "linux") {
      tray.rightClick();
    }

    setTimeout(() => {
      tray.clickItem(itemLabel);
    }, 0);
  }, label);

/**
 * The badge with no count shows, Work being signed out: the plain red mark,
 * which Linux's launcher cannot show.
 */
const SIGN_IN_MARK =
  process.platform === "linux"
    ? undefined
    : expect.objectContaining({ count: 0, text: " " });

const readBadge = (app: ElectronApplication) =>
  app.evaluate(
    () =>
      Reflect.get(globalThis, "meruTestBadge") as
        | { text: string; count: number }
        | undefined
  );

/** Sets a setting as a settings page would, its listeners told of the change. */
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

const readTrayImage = async (app: ElectronApplication) => {
  const tray = await readTray(app);

  return tray?.image;
};

const readTrayTitle = async (app: ElectronApplication) => {
  const tray = await readTray(app);

  return tray?.title;
};

const windowVisible = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().some(
      (window) => !window.getParentWindow() && window.isVisible()
    )
  );

/** Asks the shell window to close, as its close button does. */
const closeWindow = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    setTimeout(() => {
      BrowserWindow.getAllWindows()
        .find((window) => !window.getParentWindow())
        ?.close();
    }, 0);
  });

/** Gmail puts the count in its title, which polls the feed again. */
const retitle = (app: ElectronApplication, standIn: StandIn, title: string) =>
  app.evaluate(
    async ({ session, webContents }, { url, next }) => {
      const page = webContents
        .getAllWebContents()
        .find(
          (candidate) =>
            candidate.session === session.fromPartition("persist:p0") &&
            candidate.getURL().startsWith(url)
        );

      await page?.executeJavaScript(`document.title = ${JSON.stringify(next)}`);
    },
    { url: standIn.url, next: title }
  );

const profileTab = (shell: Page, name: string) =>
  shell
    .getByRole("group", { name: "Profiles" })
    .getByRole("button", { name: new RegExp(`^${name}`, "u") });

const isMacOS = process.platform === "darwin";

const quitLabel: Record<string, string> = {
  darwin: `Quit ${productName}`,
  win32: "Exit",
  linux: "Quit",
};

const QUIT = quitLabel[process.platform] ?? "Quit";

test("shows the total on the badge and the tray, clears both at zero, and jumps to a profile's Gmail from the tray", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn, { tray: true });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");

  await findPage(app, standIn.url);
  await signIn(app, standIn, "p0");
  standIn.setFeed("persist:p0", { unreadCount: 120 });
  await retitle(app, standIn, "Inbox (120)");

  await expect.poll(() => readBadge(app)).toMatchObject({ text: "99+" });
  await expect
    .poll(() => readTray(app))
    .toStrictEqual({
      image: isMacOS
        ? "IconMenuBarTemplate.png"
        : expect.stringMatching(/^IconTrayUnread-/u),
      title: isMacOS ? "120" : "",
      menu: [
        "Home (99+)",
        "Work",
        "-",
        "Do Not Disturb",
        "-",
        `Hide ${productName}`,
        "-",
        QUIT,
      ],
      checkbox: UNCHECKED,
    });

  standIn.setFeed("persist:p0", { unreadCount: 0 });
  await retitle(app, standIn, "Inbox");

  await expect.poll(() => readBadge(app)).toEqual(SIGN_IN_MARK);
  await expect
    .poll(() => readTray(app))
    .toStrictEqual({
      image: isMacOS
        ? "IconMenuBarTemplate.png"
        : expect.stringMatching(/^IconTray-/u),
      title: "",
      menu: [
        "Home",
        "Work",
        "-",
        "Do Not Disturb",
        "-",
        `Hide ${productName}`,
        "-",
        QUIT,
      ],
      checkbox: UNCHECKED,
    });

  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((window) => !window.getParentWindow())
      ?.hide();
  });
  await clickTrayItem(app, "Work");

  await expect(profileTab(shell, "Work")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(
    shell.getByRole("tablist", { name: "Tabs" }).getByRole("tab", {
      name: STAND_IN_TITLE,
      exact: true,
    })
  ).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => windowVisible(app)).toBeTruthy();
});

test("the tray opens Gmail at its home in a profile where Gmail was closed", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      { id: "p0", name: "Home" },
      {
        id: "p1",
        name: "Work",
        tabs: [
          {
            id: "calendar",
            app: "calendar",
            url: standIn.calendarUrl,
            title: CALENDAR_TITLE,
          },
        ],
        selectedTabId: "calendar",
      },
    ],
    selectedProfileId: "p0",
  });
  await writeSettings(userDataDir, { tray: true });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");

  await findPage(app, standIn.url);
  await clickTrayItem(app, "Work");

  await expect(profileTab(shell, "Work")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(
    shell
      .getByRole("tablist", { name: "Tabs" })
      .getByRole("tab", { selected: true })
  ).toHaveAccessibleName(STAND_IN_TITLE);
  await expect
    .poll(() => shownViews(app))
    .toStrictEqual([{ url: standIn.url, partition: "persist:p1" }]);
});

test("the tray's Do Not Disturb turns it on until turned off and off again, checked while it holds", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn, { tray: true });

  const app = await launchApp();

  await findPage(app, "meru-app:");
  await expect.poll(() => readTray(app)).toMatchObject({ checkbox: UNCHECKED });

  await clickTrayItem(app, "Do Not Disturb");

  await expect
    .poll(() => readState<{ doNotDisturb?: unknown }>(userDataDir))
    .toMatchObject({ doNotDisturb: { until: null } });
  await expect
    .poll(() => readTray(app))
    .toMatchObject({ checkbox: { ...UNCHECKED, checked: true } });

  await clickTrayItem(app, "Do Not Disturb");

  await expect
    .poll(() => readState<{ doNotDisturb?: unknown }>(userDataDir))
    .not.toHaveProperty("doNotDisturb");
  await expect.poll(() => readTray(app)).toMatchObject({ checkbox: UNCHECKED });
});

test("the tray's Do Not Disturb is marked Pro, disabled and unchecked on the free version", async ({
  launchApp,
  userDataDir,
}) => {
  await writeSettings(userDataDir, { tray: true });
  await writeState(userDataDir, {
    profiles: [{ id: "p0", name: "Home" }],
    selectedProfileId: "p0",
    doNotDisturb: { until: null },
  });
  await writeFile(
    path.join(userDataDir, "entitlement-stub.json"),
    JSON.stringify({ trialStartedAt: Date.now() - 15 * DAY, licenses: {} })
  );

  const app = await launchApp(NO_TRIAL);

  await findPage(app, "meru-app:");
  await expect
    .poll(() => readTray(app))
    .toMatchObject({
      checkbox: {
        label: "Do Not Disturb (Pro)",
        checked: false,
        enabled: false,
      },
    });
});

test("closing the window with the tray shown hides it, and the tray's Show or a second launch brings it back", async ({
  launchApp,
  spawnApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn, { tray: true });

  const app = await launchApp();

  await findPage(app, "meru-app:");
  await expect.poll(() => windowVisible(app)).toBeTruthy();
  await closeWindow(app);

  await expect.poll(() => windowVisible(app)).toBeFalsy();
  await expect.poll(() => readTrayMenu(app)).toContain(`Show ${productName}`);

  await clickTrayItem(app, `Show ${productName}`);

  await expect.poll(() => windowVisible(app)).toBeTruthy();

  await closeWindow(app);

  await expect.poll(() => windowVisible(app)).toBeFalsy();

  // The second instance hands over to the first and exits.
  expect(await spawnApp().exited).toBe(0);
  await expect.poll(() => windowVisible(app)).toBeTruthy();
});

/** As another app coming in front, or Meru coming back, which no test can make real. */
const setAppActive = (app: ElectronApplication, active: boolean) =>
  app.evaluate((_electron, next) => {
    Reflect.set(globalThis, "meruTestAppActive", next);
  }, active);

test("the tray offers Show for an open window while another app is in front on macOS and shows it, and Hide once Meru is in front; elsewhere Hide either way", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn, { tray: true });

  const app = await launchApp();

  await findPage(app, "meru-app:");
  await expect.poll(() => windowVisible(app)).toBeTruthy();
  await setAppActive(app, false);

  if (isMacOS) {
    await expect.poll(() => readTrayMenu(app)).toContain(`Show ${productName}`);
    await clickTrayItem(app, `Show ${productName}`);
    await expect.poll(() => windowVisible(app)).toBeTruthy();

    await setAppActive(app, true);
  }

  await expect.poll(() => readTrayMenu(app)).toContain(`Hide ${productName}`);
  await clickTrayItem(app, `Hide ${productName}`);
  await expect.poll(() => windowVisible(app)).toBeFalsy();
});

test("closing the window quits with the tray off on Windows and Linux, and the tray's Quit ends Meru", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  if (!isMacOS) {
    await seed(userDataDir, standIn, { tray: false });

    const closing = await launchApp();
    const closed = closing.waitForEvent("close");

    await findPage(closing, "meru-app:");
    await closeWindow(closing);
    await closed;
  }

  await seed(userDataDir, standIn, { tray: true });

  const app = await launchApp();
  const closed = app.waitForEvent("close");

  await findPage(app, "meru-app:");
  await expect.poll(() => readTray(app)).toBeDefined();
  await clickTrayItem(app, QUIT);
  await closed;
});

test("the tray's and badge's settings apply while Meru runs, and turning the tray off reveals a hidden window on Windows and Linux", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seed(userDataDir, standIn, { tray: true });

  const app = await launchApp();

  await findPage(app, "meru-app:");
  await findPage(app, standIn.url);
  await signIn(app, standIn, "p0");
  standIn.setFeed("persist:p0", { unreadCount: 7 });
  await retitle(app, standIn, "Inbox (7)");

  await expect.poll(() => readBadge(app)).toMatchObject({ text: "7" });
  await expect.poll(() => readTrayTitle(app)).toBe(isMacOS ? "7" : "");
  // The title's save, a change of the profiles, redraws the badge too, so it
  // lands before the badge is turned off, which only the setting's own
  // listener may then clear.
  await expect
    .poll(async () => {
      const { profiles } = await readState<{
        profiles: { id: string; tabs?: { title: string }[] }[];
      }>(userDataDir);

      return profiles.find(({ id }) => id === "p0")?.tabs?.[0]?.title;
    })
    .toBe("Inbox (7)");

  // macOS's menu bar image is a template the system colors, whatever the
  // setting; elsewhere each color has an image of its own.
  await setSetting(app, "trayIconColor", "light");
  await expect
    .poll(() => readTrayImage(app))
    .toMatch(
      isMacOS ? /^IconMenuBarTemplate\.png$/u : /^IconTrayUnread-Light\./u
    );
  await setSetting(app, "trayIconColor", "dark");
  await expect
    .poll(() => readTrayImage(app))
    .toMatch(
      isMacOS ? /^IconMenuBarTemplate\.png$/u : /^IconTrayUnread-Dark\./u
    );

  const image = await readTrayImage(app);

  await setSetting(app, "trayUnreadCount", false);
  await expect.poll(() => readTrayTitle(app)).toBe("");
  await setSetting(app, "trayUnreadCount", true);
  await expect.poll(() => readTrayTitle(app)).toBe(isMacOS ? "7" : "");

  await setSetting(app, "unreadBadge", false);
  await expect.poll(() => readBadge(app)).toEqual(SIGN_IN_MARK);
  await setSetting(app, "unreadBadge", true);
  await expect.poll(() => readBadge(app)).toMatchObject({ text: "7" });

  await setSetting(app, "tray", false);
  await expect.poll(() => readTray(app)).toBeUndefined();
  await setSetting(app, "tray", true);
  await expect.poll(() => readTrayImage(app)).toBe(image);

  await closeWindow(app);
  await expect.poll(() => windowVisible(app)).toBeFalsy();
  await setSetting(app, "tray", false);
  await expect.poll(() => readTray(app)).toBeUndefined();

  // The listener reveals the window as it takes the tray away, so it has
  // either shown by now or never will.
  await expect.poll(() => windowVisible(app)).toBe(!isMacOS);
});
