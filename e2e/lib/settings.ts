import type { ElectronApplication, Locator, Page } from "@playwright/test";

import {
  SHELL_URL,
  clickMenuItem,
  expect,
  findPage,
  writeState,
} from "./app.ts";
import type { StandIn } from "./stand-in.ts";
import { signIn } from "./stand-in.ts";
import type { FeedAnswer } from "./stand-in/feed.ts";

export const SETTINGS_URL = "meru-app://settings/";

/**
 * Tells the Settings window it gained or lost focus, as the system would; the
 * suite's app is never the active app, so the system never does.
 */
export const emitSettingsFocus = (
  app: ElectronApplication,
  event: "focus" | "blur"
) =>
  app.evaluate(
    ({ BrowserWindow }, { url, name }) => {
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().startsWith(url))
        ?.emit(name);
    },
    { url: SETTINGS_URL, name: event }
  );

/** Whether the application menu's items are enabled, by id. */
export const menuEnabled = (app: ElectronApplication, ids: readonly string[]) =>
  app.evaluate(
    ({ Menu }, itemIds) =>
      itemIds.map(
        (id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.enabled
      ),
    ids
  );

/** Runs Settings… from the app menu, and gives the Settings window's page. */
export const openSettings = async (app: ElectronApplication) => {
  // The menu is set once startup has wired it.
  await expect
    .poll(() =>
      app.evaluate(
        ({ Menu }) =>
          Menu.getApplicationMenu()?.getMenuItemById("app.settings") !== null
      )
    )
    .toBe(true);
  await clickMenuItem(app, "app.settings");

  const page = await findPage(app, SETTINGS_URL);

  await expect(
    page.getByRole("switch", { name: "Do Not Disturb" })
  ).toBeVisible();

  return page;
};

export const seedProfiles = (
  userDataDir: string,
  standIn: StandIn,
  names: readonly string[],
  selected = 0
) => {
  const ids = names.map((name) => name.toLowerCase().replaceAll(" ", "-"));

  return writeState(userDataDir, {
    profiles: names.map((name, index) => ({
      id: ids[index],
      name,
      tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
      selectedTabId: "gmail",
    })),
    selectedProfileId: ids[selected],
  });
};

/**
 * The profile's Gmail page: main marks the page of its session, since both
 * profiles' pages have the same address.
 */
export const gmailOf = async (
  app: ElectronApplication,
  standIn: StandIn,
  profileId: string
) => {
  const partition = `persist:${profileId}`;

  await expect
    .poll(() =>
      app.evaluate(
        async ({ session, webContents }, { url, mark }) => {
          const page = webContents
            .getAllWebContents()
            .find(
              (contents) =>
                contents.session === session.fromPartition(mark) &&
                contents.getURL().startsWith(url)
            );

          if (!page || page.isLoading()) {
            return false;
          }

          await page.executeJavaScript(
            `document.documentElement.dataset.e2eProfile = ${JSON.stringify(mark)}`
          );

          return true;
        },
        { url: standIn.url, mark: partition }
      )
    )
    .toBe(true);

  let found: Page | undefined;

  await expect
    .poll(async () => {
      const marks = await Promise.all(
        app
          .windows()
          .map((page) =>
            page.url().startsWith(standIn.url)
              ? page
                  .evaluate(() => document.documentElement.dataset.e2eProfile)
                  .catch(() => null)
              : null
          )
      );

      found = app.windows()[marks.indexOf(partition)];

      return found !== undefined;
    })
    .toBe(true);

  return found as Page;
};

export const scopeTab = (page: Page, name: string) =>
  page
    .getByRole("tablist", { name: "Scope" })
    .getByRole("tab", { name, exact: true });

/**
 * Stands in for the native confirmation of a profile's removal, which would
 * show on the desktop: answers it with its first button, Remove Profile, or
 * with Cancel, and keeps on `meruTestConfirmations` what each asked and
 * the title of the window it showed on.
 */
export const confirmRemovals = (app: ElectronApplication, confirm = true) =>
  app.evaluate(({ dialog, BrowserWindow }, answer) => {
    const asked: unknown[] =
      (Reflect.get(globalThis, "meruTestConfirmations") as
        | unknown[]
        | undefined) ?? [];

    Reflect.set(globalThis, "meruTestConfirmations", asked);
    dialog.showMessageBox = ((window: unknown, options: object) => {
      asked.push({
        ...options,
        window: window instanceof BrowserWindow ? window.getTitle() : undefined,
      });

      return Promise.resolve({
        response: answer ? 0 : 1,
        checkboxChecked: false,
      });
    }) as unknown as typeof dialog.showMessageBox;
  }, confirm);

/** Each confirmation asked so far: its options and the title of its window. */
export const askedRemovals = (app: ElectronApplication) =>
  app.evaluate(
    () =>
      (Reflect.get(globalThis, "meruTestConfirmations") as
        | unknown[]
        | undefined) ?? []
  );

const sections = (page: Page) =>
  page.getByRole("navigation", { name: "Settings sections" });

/** Shows a section of the Settings window from its nav. */
export const openSection = (page: Page, name: string) =>
  sections(page).getByRole("button", { name }).click();

export const profileList = (page: Page) =>
  page.getByRole("list", { name: "Profiles" });

/** Shows the Profiles list. */
export const openProfiles = async (page: Page) => {
  await openSection(page, "Profiles");
  await expect(profileList(page)).toBeVisible();
};

/** The row in the Profiles list that opens the profile's page. */
export const profileRow = (page: Page, name: string) =>
  profileList(page).getByRole("button", { name, exact: true });

/** Adds a profile with Add profile in Settings, which opens its page. */
export const addProfileInSettings = async (app: ElectronApplication) => {
  const page = await openSettings(app);

  await openProfiles(page);
  await page.getByRole("button", { name: "Add profile" }).click();
  await expect(page.getByRole("textbox", { name: "Name" })).toBeFocused();

  return page;
};

/**
 * Presses Remove… on the profile's page in Settings; the
 * confirmation is to be stood in for first.
 */
export const removeProfileInSettings = async (page: Page, name: string) => {
  await openProfiles(page);
  await profileRow(page, name).click();
  await page.getByRole("button", { name: "Remove…" }).click();
};

export interface SeededWithMail {
  id: string;
  name: string;
  /** What the profile's own session's feed answers; signed out when not given. */
  feed?: FeedAnswer;
  asleep?: boolean;
  checkMail?: boolean;
  disabled?: boolean;
}

/**
 * Launches Meru on these profiles, the first selected, each with a feed
 * signed in to the stand-in's as its own account, and waits until every
 * profile signed in has been counted.
 */
export const launchWithMail = async (
  launchApp: () => Promise<ElectronApplication>,
  userDataDir: string,
  standIn: StandIn,
  profiles: readonly SeededWithMail[]
) => {
  await writeState(userDataDir, {
    profiles: profiles.map(({ id, name, asleep, checkMail, disabled }) => ({
      id,
      name,
      ...(asleep === undefined ? {} : { asleep }),
      ...(checkMail === undefined ? {} : { checkMail }),
      ...(disabled === undefined ? {} : { disabled }),
    })),
    selectedProfileId: profiles[0]?.id,
  });

  for (const { id, feed } of profiles) {
    if (feed) {
      standIn.setFeed(`persist:${id}`, feed);
    }
  }

  const app = await launchApp();
  const shell = await findPage(app, SHELL_URL);

  for (const { id, feed } of profiles) {
    if (feed) {
      // oxlint-disable-next-line no-await-in-loop -- one session after another
      await signIn(app, standIn, id);
    }
  }

  await pollAll(app);

  return { app, shell };
};

/**
 * Polls every profile at once through the suite's hook. A wake polls them too,
 * but takes each poll as a launch's first, which notifies nothing.
 */
export const pollAll = (app: ElectronApplication) =>
  app.evaluate(() => {
    (Reflect.get(globalThis, "meruTestPollAll") as () => void)();
  });

export const profileTab = (shell: Page, name: string) =>
  shell
    .getByRole("group", { name: "Profiles" })
    .getByRole("button", { name: new RegExp(`^${name}`, "u") });

/** The titles of the notifications the suite's build captured, in order. */
export const notified = (app: ElectronApplication) =>
  app.evaluate(() =>
    (
      Reflect.get(globalThis, "meruTestNotifications") as { title: string }[]
    ).map(({ title }) => title)
  );

export const switchNamed = (page: Page, name: string) =>
  page.getByRole("switch", { name, exact: true });

export const pageLine = (page: Page, text: string | RegExp) =>
  page.getByRole("main").getByText(text);

/** The scrolling box of a Saved searches or Bookmarks dialog's list. */
const listViewport = (dialog: Locator) =>
  dialog.getByRole("button", { name: /^Move /u }).first();

/**
 * Which edges of a Saved searches or Bookmarks dialog's list fade, read
 * from the depths shadcn's `scroll-fade` gives its mask at the top and the
 * bottom.
 */
export const listFades = (dialog: Locator) =>
  listViewport(dialog).evaluate((element) => {
    const viewport = element.closest("[data-slot=scroll-area-viewport]");
    const style = viewport ? getComputedStyle(viewport) : undefined;
    // The animated value reads as a calc() mixing a percentage of the
    // mask's height, so a probe as tall as the list resolves it.
    const fadesAt = (edge: string) => {
      const box = document.createElement("div");
      const probe = document.createElement("div");

      box.style.height = `${viewport?.clientHeight ?? 0}px`;
      probe.style.height =
        style?.getPropertyValue(`--scroll-fade-${edge}`) ?? "0px";
      box.append(probe);
      document.body.append(box);

      const depth = probe.getBoundingClientRect().height;

      box.remove();

      return depth > 0;
    };

    return {
      masked: style?.maskImage.includes("gradient") ?? false,
      top: fadesAt("t"),
      bottom: fadesAt("b"),
    };
  });

/** Scrolls a Saved searches or Bookmarks dialog's list to its start, middle or end. */
export const scrollList = (dialog: Locator, to: "start" | "middle" | "end") =>
  listViewport(dialog).evaluate((element, where) => {
    const viewport = element.closest("[data-slot=scroll-area-viewport]");

    if (viewport) {
      const range = viewport.scrollHeight - viewport.clientHeight;

      viewport.scrollTop = { start: 0, middle: range / 2, end: range }[where];
    }
  }, to);
