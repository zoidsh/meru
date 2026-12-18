import type { ElectronApplication, Locator, Page } from "@playwright/test";
import { delay } from "es-toolkit";

import type { Platform } from "#core/platform.ts";
import { sidebarWidth } from "#core/sidebar.ts";
import { mainWindowMinimumSize, titlebarStart } from "#core/titlebar.ts";

import {
  SHELL_URL,
  clickMenuItem,
  expect,
  findPage,
  readState,
  readViews,
  test,
  writeSettings,
  writeState,
} from "./lib/app.ts";
import { gmailOf, openSettings } from "./lib/settings.ts";
import { showOutOfOffice } from "./lib/stand-in.ts";

const titlebar = (shell: Page) =>
  shell.getByRole("banner", { name: "Title bar" });

/**
 * An element's background as drawn, red, green and blue: a computed
 * `color-mix` stays in its mixing space, so a canvas converts it.
 */
const drawnRgb = (element: Element) => {
  const context = document.createElement("canvas").getContext("2d");

  if (!context) {
    throw new Error("No 2D canvas");
  }

  context.fillStyle = getComputedStyle(element).backgroundColor;
  context.fillRect(0, 0, 1, 1);

  const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data;

  return [red, green, blue] as const;
};

test("with two profiles the row's tab stop follows the selection once focus leaves it, a click selects the other and the shell takes its colour; Back and Forward follow the page's history, and Reload loads it again", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p0",
        name: "Home",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          { id: "c", app: "calendar", url: standIn.calendarUrl, title: "" },
        ],
        selectedTabId: "c",
      },
      { id: "p1", name: "Work" },
    ],
    selectedProfileId: "p0",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const bar = titlebar(shell);
  const profile = (name: string) =>
    bar
      .getByRole("group", { name: "Profiles" })
      .getByRole("button", { name: new RegExp(`^${name}`, "u") });
  const back = bar.getByRole("button", { name: "Back" });
  const forward = bar.getByRole("button", { name: "Forward" });
  // Named Stop while the page loads.
  const reload = bar.getByRole("button", { name: "Reload" });
  const calendar = await findPage(app, standIn.calendarUrl);

  await expect(reload).toBeEnabled();
  await expect(back).toBeDisabled();
  await expect(forward).toBeDisabled();

  await calendar.getByRole("link", { name: "Next week" }).click();

  await expect(back).toBeEnabled();
  await expect(forward).toBeDisabled();

  await back.click();

  await expect(forward).toBeEnabled();
  await expect(back).toBeDisabled();
  await expect(reload).toBeEnabled();

  const before = standIn.requests().calendar;

  await reload.click();

  await expect.poll(() => standIn.requests().calendar).toBe(before + 1);
  await expect(reload).toBeEnabled();

  const shellColour = () =>
    bar.evaluate((element) => getComputedStyle(element).backgroundColor);
  const homeColour = await shellColour();

  await expect(profile("Home")).toHaveAttribute("aria-pressed", "true");

  // Home's colour is the palette's blue: its shell and its selected button
  // lean blue, not toward the hue a grey's oklch form names.
  const [shellRgb, selectedRgb] = await Promise.all([
    bar.evaluate(drawnRgb),
    profile("Home").evaluate(drawnRgb),
  ]);

  expect(shellRgb[2]).toBeGreaterThan(shellRgb[0]);
  expect(selectedRgb[2]).toBeGreaterThan(selectedRgb[0]);

  // An arrow moves the row's one tab stop; once focus leaves the row it goes
  // back to the selected profile.
  await profile("Home").focus();
  await shell.keyboard.press("ArrowRight");

  await expect(profile("Work")).toBeFocused();
  await expect(profile("Work")).toHaveAttribute("tabindex", "0");
  await expect(profile("Home")).toHaveAttribute("tabindex", "-1");

  await shell.keyboard.press("Shift+Tab");

  await expect(profile("Work")).not.toBeFocused();
  await expect(profile("Home")).toHaveAttribute("tabindex", "0");
  await expect(profile("Work")).toHaveAttribute("tabindex", "-1");
  await profile("Work").click();

  await expect(profile("Work")).toHaveAttribute("aria-pressed", "true");
  await expect(profile("Home")).toHaveAttribute("aria-pressed", "false");
  await expect.poll(shellColour).not.toBe(homeColour);
  // Work's Gmail page has no history yet.
  await expect(back).toBeDisabled();
});

/** A shortcut as the platform writes it: `mac` on macOS, `other` elsewhere. */
const keys = (mac: string, other: string) =>
  process.platform === "darwin" ? mac : other;

test("each control's title names it and its shortcut, a narrow tab's names the tab, and Chromium adds a title only where it says more than the name", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p0",
        name: "Home",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          { id: "c", app: "calendar", url: standIn.calendarUrl, title: "" },
        ],
        selectedTabId: "gmail",
      },
      { id: "p1", name: "Work" },
    ],
    selectedProfileId: "p0",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const bar = titlebar(shell);
  const reload = bar.getByRole("button", { name: "Reload" });
  const reloadTitle = `Reload (${keys("⌃⇧R", "F5")})`;
  const workKeys = keys("⌃⌘2", "Ctrl+2");

  await findPage(app, standIn.url);
  await expect(reload).toBeEnabled();
  await expect(reload).toHaveAttribute("title", reloadTitle);
  await expect(bar.getByRole("button", { name: "Sidebar" })).toHaveAttribute(
    "title",
    `Hide sidebar (${keys("⌃⌘L", "Ctrl+Alt+D")})`
  );
  // The stand-in signs in no session of Work's, so its title says so too.
  await expect(
    bar
      .getByRole("group", { name: "Profiles" })
      .getByRole("button", { name: /^Work/u })
  ).toHaveAttribute("title", `Work, sign in required (${workKeys})`);

  const calendar = shell
    .getByRole("tablist", { name: "Tabs" })
    .getByRole("tab")
    .nth(1);
  const calendarTitle = (await calendar.textContent()) ?? "";

  expect(calendarTitle).not.toBe("");
  // Never selected, so never loaded: asleep.
  await expect(calendar).toHaveAttribute("title", `${calendarTitle} · asleep`);

  // Chromium reads a title as the description unless the name came from
  // content with the same text; an aria-label equal to the title would have
  // it read twice, so such a button has the title alone.
  const session = await shell.context().newCDPSession(shell);
  const description = async (name: string) => {
    const { result } = await session.send("Runtime.evaluate", {
      expression: "document",
    });
    const { nodes } = await session.send("Accessibility.queryAXTree", {
      objectId: result.objectId ?? "",
      accessibleName: name,
      role: "button",
    });

    return nodes[0]?.description?.value ?? "";
  };

  await expect.poll(() => description("Reload")).toBe(reloadTitle);
  await expect.poll(() => description("Expand sidebar")).toBe("");

  await shell.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(
    shell.getByRole("button", { name: "Collapse sidebar" })
  ).toBeAttached();
  await expect(calendar).not.toHaveAttribute("title");
});

test("with the sidebar wide the first profile button starts where the page does; narrow and hidden, the profiles follow the page's navigation one gap after it", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p0",
        name: "Home",
        // A tab beside Gmail, so the sidebar shows.
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          { id: "c", app: "calendar", url: standIn.calendarUrl, title: "" },
        ],
        selectedTabId: "gmail",
      },
      { id: "p1", name: "Work" },
    ],
    selectedProfileId: "p0",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const bar = titlebar(shell);
  const first = bar
    .getByRole("group", { name: "Profiles" })
    .getByRole("button", { name: /^Home/u });
  const reload = bar.getByRole("button", { name: "Reload" });
  const narrow = shell.getByRole("button", { name: "Collapse sidebar" });
  const pageLeft = async () => {
    const { views } = await readViews(app);

    return views.find((view) => view.visible)?.bounds.x;
  };
  const profilesLeft = async () => {
    const box = await first.boundingBox();

    return box?.x;
  };
  // From the navigation's last button to the first profile.
  const afterNavigation = async () => {
    const button = await reload.boundingBox();
    const profile = await first.boundingBox();

    return (profile?.x ?? 0) - (button?.x ?? 0) - (button?.width ?? 0);
  };

  await findPage(app, standIn.url);

  if ((await narrow.count()) === 0) {
    await shell.getByRole("button", { name: "Expand sidebar" }).click();
  }

  await expect.poll(pageLeft).toBe(224);
  await expect.poll(profilesLeft).toBe(224);

  await narrow.click();
  await expect
    .poll(pageLeft)
    .toBe(sidebarWidth("narrow", process.platform as Platform));
  await expect.poll(afterNavigation).toBe(8);

  await clickMenuItem(app, "sidebar.toggle");
  await expect.poll(pageLeft).toBe(8);
  await expect.poll(afterNavigation).toBe(8);
});

/** The main window's minimum, outer size. */
const { width: SMALLEST_WIDTH, height: SMALLEST_HEIGHT } =
  mainWindowMinimumSize(process.platform as Platform);

const SMALLEST = [SMALLEST_WIDTH, SMALLEST_HEIGHT];

/** How much further the title bar starts on macOS than on Windows and Linux. */
const START_DIFFERENCE = titlebarStart("darwin") - titlebarStart("linux");

/** The band over a clipped end of the profile row that its arrow and fade cover. */
const FADE = 40;

test("at its smallest, with the sidebar hidden and two profiles, every titlebar button is in the window and either profile, selected, shows whole clear of the arrows", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: ["Home", "Work"].map((name) => ({
      id: name.toLowerCase(),
      name,
      tabs: [
        { id: `${name}-gmail`, app: "gmail", url: standIn.url, title: "" },
      ],
      selectedTabId: `${name}-gmail`,
    })),
    selectedProfileId: "work",
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const bar = titlebar(shell);
  const row = bar.getByRole("group", { name: "Profiles" });

  await findPage(app, standIn.url);
  await expect(
    bar.getByRole("button", { name: "New tab", exact: true })
  ).toBeVisible();
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1, 1);
  });
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]?.getSize()
      )
    )
    .toStrictEqual(SMALLEST);

  const width = await shell.evaluate(() => window.innerWidth);

  for (const name of [
    "Sidebar",
    "Back",
    "Forward",
    "Reload",
    "New tab",
    "Unified inbox",
    "Saved searches",
    "Downloads",
    "Do Not Disturb",
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- one button at a time
    const box = await bar
      .getByRole("button", { name, exact: true })
      .boundingBox();

    expect(box ? box.x + box.width : Infinity, name).toBeLessThanOrEqual(width);
  }

  /** How much of the row's end on `side` an arrow covers, if one shows. */
  const arrow = async (side: string) =>
    (await bar
      .getByRole("button", { name: `Scroll profiles ${side}` })
      .count()) > 0
      ? FADE
      : 0;
  const clearOfArrows = async (name: string) => {
    const outer = await row.boundingBox();
    const inner = await row
      .getByRole("button", { name: new RegExp(`^${name}`, "u") })
      .boundingBox();
    const left = await arrow("left");
    const right = await arrow("right");

    // A button's width is fractional; the row's is whole.
    return (
      outer !== null &&
      inner !== null &&
      Math.round(inner.x) >= outer.x + left &&
      Math.round(inner.x + inner.width) <= outer.x + outer.width - right
    );
  };

  await expect.poll(() => clearOfArrows("Work")).toBe(true);
  await clickMenuItem(app, "profile.select.1");
  await expect.poll(() => clearOfArrows("Home")).toBe(true);
});

/** Six of the Google apps a list can show. */
const SIX_APPS = [
  ["calendar", "Calendar"],
  ["drive", "Drive"],
  ["docs", "Docs"],
  ["sheets", "Sheets"],
  ["slides", "Slides"],
  ["meet", "Meet"],
] as const;

/** The title bar's button while Gmail's out-of-office banner is hidden. */
const OUT_OF_OFFICE = "Open Gmail settings to turn off out of office";

/**
 * At 576 on macOS, with two profiles, the sidebar hidden, Gmail in front and
 * the out-of-office button showing, the profile row's width and the drag
 * gap's after it for each count of Expanded apps from none: the spec's
 * measures less the button's 32px, until the sixth app no longer fits and
 * the apps give way to the one button.
 */
const MACOS_ROW_AND_GAP = [
  [104, 64],
  [72, 64],
  [40, 64],
  [8, 64],
  [0, 40],
  [0, 8],
  [72, 64],
];

/** The drag gap while the profile row still has width to yield. */
const GAP = 64;

/** The drag gap's floor, once the profile row has yielded all its width. */
const GAP_FLOOR = 8;

/** The narrowest the profile row draws its arrows and fades at. */
const ARROWS_FROM = 80;

/** An element's left and right edges, drawn or hidden, to the pixel. */
const span = (locator: Locator) =>
  locator.evaluate((element) => {
    const { left, right } = element.getBoundingClientRect();

    return { left: Math.round(left), right: Math.round(right) };
  });

/**
 * Gives the main window, not Settings', this outer width at the smallest
 * height, and waits for the shell to have laid out at its new width.
 */
/**
 * How much of the title bar the window controls overlay takes at each end,
 * none where it does not show, as on macOS.
 */
const controlsBeside = () => {
  // TypeScript's DOM types have no window controls overlay yet.
  const overlay = Reflect.get(navigator, "windowControlsOverlay") as
    | { visible: boolean; getTitlebarAreaRect: () => DOMRect }
    | undefined;

  if (!overlay?.visible) {
    return [0, 0];
  }

  const { x, width } = overlay.getTitlebarAreaRect();

  return [x, window.innerWidth - x - width];
};

const resizeMain = async (
  app: ElectronApplication,
  shell: Page,
  outerWidth: number
) => {
  // The window controls keep their width, but Chromium moves the free area
  // beside them a frame or more after the page has the new width.
  const controls = await shell.evaluate(controlsBeside);

  await app.evaluate(
    ({ BrowserWindow }, { next, shellUrl }) => {
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().startsWith(shellUrl))
        ?.setSize(next, 1);
    },
    { next: outerWidth, shellUrl: SHELL_URL }
  );
  await expect
    .poll(() =>
      app.evaluate(
        ({ BrowserWindow }, shellUrl) =>
          BrowserWindow.getAllWindows()
            .find((window) => window.webContents.getURL().startsWith(shellUrl))
            ?.getSize(),
        SHELL_URL
      )
    )
    .toStrictEqual([outerWidth, SMALLEST_HEIGHT]);

  const [contentWidth] = await app.evaluate(
    ({ BrowserWindow }, shellUrl) =>
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().startsWith(shellUrl))
        ?.getContentSize() ?? [],
    SHELL_URL
  );

  // Read after a whole frame, whose layout and observers have run, has
  // passed at the new width.
  await expect
    .poll(() =>
      shell.evaluate(
        () =>
          // oxlint-disable-next-line promise/avoid-new -- a frame is only had by waiting for one
          new Promise<number>((resolve) => {
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                resolve(window.innerWidth);
              })
            );
          })
      )
    )
    .toBe(contentWidth);
  await expect
    .poll(() => shell.evaluate(controlsBeside))
    .toStrictEqual(controls);
};

/** Calls Settings' contract as its page would, to edit a profile's list. */
const callSettings = (
  settings: Page,
  name: "addTitlebarApp" | "removeTitlebarApp",
  request: { profileId: string; appId: string }
) =>
  settings.evaluate(
    async ([call, body]) => {
      const { calls } = Reflect.get(window, "meru") as {
        calls: Record<string, (body: unknown) => Promise<unknown>>;
      };

      await calls[call]?.(body);
    },
    [name, request] as const
  );

test("at its smallest, with two profiles, the sidebar hidden, Gmail in front and every right-hand button showing, the out-of-office one included, each Expanded Google app takes the profile row's width before the drag gap gives up more than its 8px floor, and apps that no longer fit give way to the one button; the row draws no arrow below 80px and nothing at zero, keeps the selected profile in view, and its shortcut still selects", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: ["Home", "Work"].map((name) => ({
      id: name.toLowerCase(),
      name,
      tabs: [
        { id: `${name}-gmail`, app: "gmail", url: standIn.url, title: "" },
      ],
      selectedTabId: `${name}-gmail`,
    })),
    selectedProfileId: "work",
  });
  await writeSettings(userDataDir, {
    titlebarAppsDisplay: "expanded",
    hideOutOfOfficeBanner: true,
  });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const bar = titlebar(shell);
  const row = bar.getByRole("group", { name: "Profiles", includeHidden: true });
  const work = row.getByRole("button", { name: /^Work/u, includeHidden: true });
  const newTab = bar.getByRole("button", { name: "New tab", exact: true });
  const launcher = bar.getByRole("button", {
    name: "Open Google app",
    exact: true,
  });

  const resize = (outerWidth: number) => resizeMain(app, shell, outerWidth);

  const gmail = await gmailOf(app, standIn, "work");

  await showOutOfOffice(gmail, true);
  // The page reads the banner again at its next move.
  await gmail.evaluate(() => {
    location.hash = "#inbox/1";
  });
  await expect(newTab).toBeVisible();
  await expect(
    bar.getByRole("button", { name: OUT_OF_OFFICE, exact: true })
  ).toBeVisible();

  const settings = await openSettings(app);
  /** The row's width, the drag gap after it, and the room the two share. */
  const measure = async () => {
    const outer = await span(row);
    const next = await span(newTab);

    return {
      rowWidth: outer.right - outer.left,
      gap: next.left - outer.right,
      room: next.left - outer.left,
      content: await row.evaluate((element) => element.scrollWidth),
    };
  };
  const arrows = () =>
    bar.getByRole("button", { name: /^Scroll profiles/u }).count();
  /** The selected profile shows whole, or fills the row where the row is narrower. */
  const selectedInView = async () => {
    const outer = await span(row);
    const inner = await span(work);
    const inside = inner.left >= outer.left && inner.right <= outer.right;
    const covering = inner.left <= outer.left && inner.right >= outer.right;

    return inside || covering;
  };

  /**
   * Adds the six apps one by one at this outer width, checking the row, the
   * gap and every button at each count; the macOS table holds at 576 alone.
   */
  const addEach = async (outerWidth: number) => {
    await resize(outerWidth);

    const width = await shell.evaluate(() => window.innerWidth);

    for (let count = 0; count <= SIX_APPS.length; count += 1) {
      const added = SIX_APPS[count - 1];

      if (added) {
        // oxlint-disable-next-line no-await-in-loop -- one app after another
        await callSettings(settings, "addTitlebarApp", {
          profileId: "work",
          appId: added[0],
        });
        // oxlint-disable-next-line no-await-in-loop -- one app after another
        await expect(
          bar.getByRole("button", { name: added[1], exact: true }).or(launcher)
        ).toBeVisible();
      }

      // oxlint-disable-next-line no-await-in-loop -- one count after another
      const folded = await launcher.isVisible();

      // oxlint-disable-next-line no-await-in-loop -- one count after another
      const { rowWidth, gap, room, content } = await measure();
      const expected = Math.min(Math.max(room - GAP, 0), content);

      expect([rowWidth, gap], `${count} apps`).toStrictEqual([
        expected,
        Math.max(room - expected, GAP_FLOOR),
      ]);

      if (process.platform === "darwin" && outerWidth === SMALLEST_WIDTH) {
        expect([rowWidth, gap], `${count} apps`).toStrictEqual(
          MACOS_ROW_AND_GAP[count]
        );
      }

      for (const name of [
        "Sidebar",
        "Back",
        "Forward",
        "Reload",
        "New tab",
        ...(folded
          ? ["Open Google app"]
          : SIX_APPS.slice(0, count).map(([, each]) => each)),
        "Unified inbox",
        "Saved searches",
        OUT_OF_OFFICE,
        "Downloads",
        "Do Not Disturb",
        ...(process.platform === "darwin" ? [] : ["Menu"]),
      ]) {
        // oxlint-disable-next-line no-await-in-loop -- one button at a time
        const box = await bar
          .getByRole("button", { name, exact: true })
          .boundingBox();

        expect(box ? box.x + box.width : Infinity, name).toBeLessThanOrEqual(
          width
        );
      }

      if (rowWidth < ARROWS_FROM) {
        // oxlint-disable-next-line no-await-in-loop -- one count after another
        await expect.poll(arrows, `${count} apps`).toBe(0);
      }

      if (rowWidth === 0) {
        // oxlint-disable-next-line no-await-in-loop -- one count after another
        await expect(row).toBeHidden();
        // Hidden, so neither the Tab key nor a screen reader reaches it.
        // oxlint-disable-next-line no-await-in-loop -- one count after another
        await expect(work).toHaveCSS("visibility", "hidden");
        // oxlint-disable-next-line no-await-in-loop -- one count after another
        await expect(
          bar.getByRole("button", { name: /^(?:Home|Work)/u })
        ).toHaveCount(0);
      } else {
        // oxlint-disable-next-line no-await-in-loop -- one count after another
        await expect.poll(selectedInView, `${count} apps`).toBe(true);
      }
    }
  };

  // At 72px past macOS's smallest, where its row reaches 80px among its
  // widths and both fades show over a row too narrow to clear them, or at
  // the smallest width where that is less; then, the apps taken out again,
  // at the smallest itself.
  await addEach(
    Math.max(
      mainWindowMinimumSize("darwin").width + START_DIFFERENCE,
      SMALLEST_WIDTH
    )
  );

  for (const [appId] of SIX_APPS) {
    // oxlint-disable-next-line no-await-in-loop -- one app after another
    await callSettings(settings, "removeTitlebarApp", {
      profileId: "work",
      appId,
    });
  }

  await expect(
    bar.getByRole("button", { name: "Calendar", exact: true })
  ).toHaveCount(0);
  await addEach(SMALLEST_WIDTH);

  await clickMenuItem(app, "profile.select.1");
  await expect
    .poll(async () => {
      const state = await readState<{ selectedProfileId: string }>(userDataDir);

      return state.selectedProfileId;
    })
    .toBe("home");
});

/** Ten Google apps, more than fit the smallest window on any platform. */
const TEN_APPS = [
  ["appsScript", "Apps Script"],
  ["calendar", "Calendar"],
  ["classroom", "Classroom"],
  ["contacts", "Contacts"],
  ["docs", "Docs"],
  ["drive", "Drive"],
  ["forms", "Forms"],
  ["groups", "Groups"],
  ["keep", "Keep"],
  ["meet", "Meet"],
] as const;

test("Expanded Google app buttons that do not fit the title bar give way to the one Open Google app button, and come back from the first width they fit at, once the profile row is gone and the drag gap is down to its floor; at that edge neither form flickers", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: ["Home", "Work"].map((name) => ({
      id: name.toLowerCase(),
      name,
      tabs: [
        { id: `${name}-gmail`, app: "gmail", url: standIn.url, title: "" },
      ],
      selectedTabId: `${name}-gmail`,
      titlebarApps: TEN_APPS.map(([appId]) => appId),
    })),
    selectedProfileId: "work",
  });
  await writeSettings(userDataDir, { titlebarAppsDisplay: "expanded" });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const bar = titlebar(shell);
  const row = bar.getByRole("group", { name: "Profiles", includeHidden: true });
  const newTab = bar.getByRole("button", { name: "New tab", exact: true });
  const launcher = bar.getByRole("button", {
    name: "Open Google app",
    exact: true,
  });
  const appButtons = bar.getByRole("button", {
    name: new RegExp(
      `^(?:${TEN_APPS.map(([, name]) => name).join("|")})$`,
      "u"
    ),
  });

  await findPage(app, standIn.url);

  /** Which form the title bar settles on at this outer width. */
  const formAt = async (outerWidth: number) => {
    await resizeMain(app, shell, outerWidth);
    await expect
      .poll(
        async () => (await launcher.count()) + (await appButtons.count()),
        `${outerWidth}px`
      )
      .toBeGreaterThan(0);

    return (await launcher.count()) === 1 ? "launcher" : "buttons";
  };

  /** How often the title bar's buttons change over half a second. */
  const changesOverHalfASecond = async () => {
    await bar.evaluate((header) => {
      const changes = { count: 0 };
      const observer = new MutationObserver((records) => {
        changes.count += records.length;
      });

      observer.observe(header, { childList: true, subtree: true });
      Reflect.set(window, "titlebarChanges", { changes, observer });
    });
    await delay(500);

    return bar.evaluate(() => {
      const { changes, observer } = Reflect.get(window, "titlebarChanges") as {
        changes: { count: number };
        observer: MutationObserver;
      };

      observer.disconnect();

      return changes.count;
    });
  };

  /** Whether every button of the title bar ends inside the window. */
  const allInside = () =>
    bar.evaluate((header) =>
      [...header.querySelectorAll("button")]
        .filter((button) => button.checkVisibility())
        .every(
          (button) =>
            Math.round(button.getBoundingClientRect().right) <=
            window.innerWidth
        )
    );

  expect(await formAt(SMALLEST_WIDTH)).toBe("launcher");
  await expect(appButtons).toHaveCount(0);
  expect(await allInside()).toBe(true);

  // The first width, by 16px and then by 1px, that the buttons show at.
  let coarse = SMALLEST_WIDTH;

  // oxlint-disable-next-line no-await-in-loop -- one width after another
  while ((await formAt(coarse)) === "launcher") {
    coarse += 16;
    expect(coarse, "the buttons never fit").toBeLessThan(1400);
  }

  let edge = coarse - 15;

  // oxlint-disable-next-line no-await-in-loop -- one width after another
  while ((await formAt(edge)) === "launcher") {
    edge += 1;
  }

  await expect(appButtons).toHaveCount(TEN_APPS.length);
  await expect(launcher).toHaveCount(0);
  expect(await allInside()).toBe(true);

  const rowBox = await row.evaluate((element) => {
    const { right, width } = element.getBoundingClientRect();

    return { right, width };
  });
  const newTabLeft = await newTab.evaluate(
    (element) => element.getBoundingClientRect().left
  );

  // The profile row has yielded all its width and the drag gap is at its
  // 8px floor, give or take the pixel the window was widened by.
  expect(Math.round(rowBox.width)).toBe(0);
  expect(newTabLeft - rowBox.right).toBeGreaterThanOrEqual(GAP_FLOOR - 0.5);
  expect(newTabLeft - rowBox.right).toBeLessThan(GAP_FLOOR + 1.5);
  expect(await changesOverHalfASecond()).toBe(0);

  expect(await formAt(edge - 1)).toBe("launcher");
  expect(await allInside()).toBe(true);
  expect(await changesOverHalfASecond()).toBe(0);

  expect(await formAt(edge)).toBe("buttons");
  expect(await changesOverHalfASecond()).toBe(0);
});

test("Expanded Google app buttons that no longer fit are never painted overflowing: not as the window narrows, nor as the sidebar hides on a narrow window and the control moves into the title bar", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: ["Home", "Work"].map((name) => ({
      id: name.toLowerCase(),
      name,
      // A tab beside Gmail, so the sidebar can show.
      tabs: [
        { id: `${name}-gmail`, app: "gmail", url: standIn.url, title: "" },
        {
          id: `${name}-c`,
          app: "calendar",
          url: standIn.calendarUrl,
          title: "",
        },
      ],
      selectedTabId: `${name}-gmail`,
      titlebarApps: TEN_APPS.map(([appId]) => appId),
    })),
    selectedProfileId: "work",
  });
  await writeSettings(userDataDir, { titlebarAppsDisplay: "expanded" });

  const app = await launchApp();
  const shell = await findPage(app, "meru-app:");
  const bar = titlebar(shell);
  const launcher = bar.getByRole("button", {
    name: "Open Google app",
    exact: true,
  });
  const meet = bar.getByRole("button", { name: "Meet", exact: true });
  const collapse = shell.getByRole("button", { name: "Collapse sidebar" });
  const expand = shell.getByRole("button", { name: "Expand sidebar" });

  await findPage(app, standIn.url);

  /**
   * Records, from now on, whether an app button ends past the window: in an
   * observer made after the app's, so it runs once the app's callback has
   * drawn its answer, and at the start of each frame.
   */
  const watch = () =>
    bar.evaluate((header) => {
      const seen: { when: string; over: boolean; width: number }[] = [];
      const errors: string[] = [];
      const record = (when: string) => {
        seen.push({
          when,
          over: [...header.querySelectorAll("[data-titlebar-app]")].some(
            (button) =>
              button.getBoundingClientRect().right > window.innerWidth + 0.5
          ),
          width: window.innerWidth,
        });
      };
      const observer = new ResizeObserver(() => {
        record("observer");
      });
      const right = header.lastElementChild;

      observer.observe(header);

      if (right) {
        observer.observe(right);
      }

      let frame = 0;
      const everyFrame = () => {
        record("frame");
        frame = requestAnimationFrame(everyFrame);
      };

      frame = requestAnimationFrame(everyFrame);
      window.addEventListener("error", (event) => {
        errors.push(event.message);
      });
      Reflect.set(window, "titlebarWatch", {
        seen,
        errors,
        stop: () => {
          observer.disconnect();
          cancelAnimationFrame(frame);
        },
      });
    });
  /**
   * What was recorded, once two more frames have run: a change the shell
   * drew between frames, such as the sidebar hiding, reads as done before
   * the frame that paints it, which would otherwise go unwatched.
   */
  const watched = () =>
    bar.evaluate(async () => {
      const { seen, errors, stop } = Reflect.get(window, "titlebarWatch") as {
        seen: { when: string; over: boolean; width: number }[];
        errors: string[];
        stop: () => void;
      };

      // oxlint-disable-next-line promise/avoid-new -- a frame is only had by waiting for one
      await new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
      stop();

      return {
        overflowing: seen.filter(({ over }) => over),
        observed: seen.some(({ when }) => when === "observer"),
        errors,
      };
    });

  // The sidebar hidden, at 1000 the ten buttons fit.
  if ((await collapse.count()) > 0 || (await expand.count()) > 0) {
    await clickMenuItem(app, "sidebar.toggle");
  }
  await resizeMain(app, shell, 1000);
  await expect(meet).toBeVisible();

  await watch();
  await resizeMain(app, shell, SMALLEST_WIDTH);
  await expect(launcher).toBeVisible();
  await expect(meet).toHaveCount(0);
  expect(await watched()).toStrictEqual({
    overflowing: [],
    observed: true,
    errors: [],
  });

  // The sidebar shown, the control is at its foot; hidden, it comes back
  // to the title bar as the one button, never as the ten.
  await clickMenuItem(app, "sidebar.toggle");
  await expect(launcher).toHaveCount(0);
  await expect(meet).toHaveCount(0);

  await watch();
  await clickMenuItem(app, "sidebar.toggle");
  await expect(launcher).toBeVisible();
  await expect(meet).toHaveCount(0);
  expect(await watched()).toStrictEqual({
    overflowing: [],
    observed: true,
    errors: [],
  });
});
