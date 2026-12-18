import type { ElectronApplication, Page } from "@playwright/test";

import {
  clickMenuItem,
  expect,
  findPage,
  readSounds,
  test,
  writeState,
} from "./lib/app.ts";
import { KEYS, pressInPage } from "./lib/keys.ts";
import { findTitlebar, readOwnWindows } from "./lib/own-window.ts";
import type { StandIn } from "./lib/stand-in.ts";
import { CALENDAR_TITLE, CHAT_TITLE, NEXT_WEEK_PATH } from "./lib/stand-in.ts";

interface Captured {
  title: string;
  subtitle?: string;
  body: string;
  silent?: boolean;
  timeoutType?: string;
  shown: boolean;
}

/** What the suite's build captured in place of showing, in order. */
const captured = (app: ElectronApplication) =>
  app.evaluate(() =>
    (Reflect.get(globalThis, "meruTestNotifications") as Captured[]).map(
      ({ title, body, silent, timeoutType, shown }) => ({
        title,
        body,
        silent,
        ...(timeoutType === undefined ? {} : { timeoutType }),
        shown,
      })
    )
  );

const clickNotification = (app: ElectronApplication, index: number) =>
  app.evaluate((_electron, at) => {
    (
      Reflect.get(globalThis, "meruTestNotifications") as {
        click: () => void;
      }[]
    )[at]?.click();
  }, index);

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

/** Sets the profile's own value of `key`, as its page in Settings does. */
const setOverride = (
  app: ElectronApplication,
  profileId: string,
  key: string,
  value: unknown
) =>
  app.evaluate(
    async (_electron, change) => {
      const settings = Reflect.get(globalThis, "meruTestSettings") as {
        setOverride: (
          profileId: string,
          key: string,
          value: unknown
        ) => Promise<void>;
      };

      await settings.setOverride(change.profileId, change.key, change.value);
    },
    { profileId, key, value }
  );

const tab = (shell: Page, title: string | RegExp) =>
  shell.getByRole("tablist", { name: "Tabs" }).getByRole("tab", {
    name: title,
    exact: true,
  });

/**
 * One profile with a Calendar and a Meet tab, Calendar selected, and the
 * `extra` tabs after them.
 */
const launch = async (
  launchApp: () => Promise<ElectronApplication>,
  userDataDir: string,
  standIn: StandIn,
  extra: object[] = []
) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p0",
        name: "Home",
        tabs: [
          { id: "c", app: "calendar", url: standIn.calendarUrl, title: "" },
          { id: "m", app: "meet", url: standIn.meetUrl, title: "" },
          ...extra,
        ],
        selectedTabId: "c",
      },
    ],
    selectedProfileId: "p0",
  });

  const app = await launchApp();

  return {
    app,
    shell: await findPage(app, "meru-app:"),
    calendar: await findPage(app, standIn.calendarUrl),
  };
};

const permission = (page: Page) => page.evaluate(() => Notification.permission);

const soundNames = async (app: ElectronApplication) => {
  const sounds = await readSounds(app);

  return sounds.map(({ sound }) => sound);
};

/** Whether each page at `url` is muted. */
const muted = (app: ElectronApplication, url: string) =>
  app.evaluate(
    ({ webContents }, prefix) =>
      webContents
        .getAllWebContents()
        .filter((each) => each.getURL().startsWith(prefix))
        .map((each) => each.isAudioMuted()),
    url
  );

test("a Google app's notification shows as Meru's own, named by its app, with the other notifications' sound once in its quiet period, and a click shows its tab, not the app's links tab", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell, calendar } = await launch(
    launchApp,
    userDataDir,
    standIn,
    [
      {
        id: "links",
        app: "calendar",
        url: `${standIn.calendarUrl}${NEXT_WEEK_PATH.slice(1)}`,
        title: "Links",
        opensLinks: true,
      },
    ]
  );

  await expect.poll(() => permission(calendar)).toBe("granted");
  // An older page's way of asking, which is told too.
  await expect(
    calendar.evaluate(
      () =>
        // oxlint-disable-next-line promise/avoid-new -- the callback is what is proved
        new Promise((resolve) => {
          void Notification.requestPermission(resolve);
        })
    )
  ).resolves.toBe("granted");

  await calendar.evaluate(() => {
    // oxlint-disable-next-line no-new -- the page shows it by constructing it
    new Notification("Standup", {
      body: "Room 4",
      tag: "event-1",
      requireInteraction: true,
      icon: "https://example.com/icon.png",
    });
  });

  await expect
    .poll(() => captured(app))
    .toStrictEqual([
      {
        title: "Calendar",
        body: "Standup\nRoom 4",
        silent: true,
        timeoutType: "never",
        shown: true,
      },
    ]);
  await expect.poll(() => soundNames(app)).toStrictEqual(["nod"]);

  // A registration's, which Calendar uses, with the same tag in its place.
  await calendar.evaluate(async () => {
    const registration = Object.create(
      ServiceWorkerRegistration.prototype
    ) as ServiceWorkerRegistration;

    await registration.showNotification("Standup", {
      body: "Now",
      tag: "event-1",
    });
  });

  await expect
    .poll(() => captured(app))
    .toStrictEqual([
      {
        title: "Calendar",
        body: "Standup\nRoom 4",
        silent: true,
        timeoutType: "never",
        shown: false,
      },
      {
        title: "Calendar",
        body: "Standup\nNow",
        silent: true,
        shown: true,
      },
    ]);
  expect(await soundNames(app)).toStrictEqual(["nod"]);

  // Not loaded yet, so named by its app.
  await tab(shell, "Meet").click();

  const meet = await findPage(app, standIn.meetUrl);

  await meet.evaluate(() => {
    // oxlint-disable-next-line no-new -- the page shows it by constructing it
    new Notification("Ada is asking to join");
  });

  await expect
    .poll(async () => {
      const all = await captured(app);

      return all.at(-1);
    })
    .toStrictEqual({
      title: "Meet",
      body: "Ada is asking to join",
      silent: true,
      shown: true,
    });
  // Within the five seconds since Calendar's sound, so silent.
  expect(await soundNames(app)).toStrictEqual(["nod"]);

  await clickNotification(app, 1);

  await expect(tab(shell, CALENDAR_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect(tab(shell, "Links")).toHaveAttribute("aria-selected", "false");
});

test("Chat's notifications show as Meru's own, named Chat, sounded unless the page asks for silence, held by Do Not Disturb and the profile's switch, and a click shows the Chat tab", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell } = await launch(launchApp, userDataDir, standIn, [
    { id: "ch", app: "chat", url: standIn.chatUrl, title: "" },
  ]);
  const moon = shell
    .getByRole("banner", { name: "Title bar" })
    .getByRole("button", { name: "Do Not Disturb" });

  // Not loaded yet, so named by its app.
  await tab(shell, "Chat").click();

  const chat = await findPage(app, standIn.chatUrl);
  const notify = (title: string) =>
    chat.evaluate((text) => {
      // oxlint-disable-next-line no-new -- the page shows it by constructing it
      new Notification(text, { body: "Lunch?" });
    }, title);

  await expect.poll(() => permission(chat)).toBe("granted");

  await chat.evaluate(async () => {
    const registration = Object.create(
      ServiceWorkerRegistration.prototype
    ) as ServiceWorkerRegistration;

    await registration.showNotification("Ada", {
      body: "Are you there?",
      silent: true,
    });
  });
  await expect
    .poll(() => captured(app))
    .toStrictEqual([
      { title: "Chat", body: "Ada\nAre you there?", silent: true, shown: true },
    ]);
  expect(await soundNames(app)).toStrictEqual([]);

  await notify("Grace");
  await expect.poll(() => soundNames(app)).toStrictEqual(["nod"]);
  const sounded = await captured(app);

  expect(sounded.at(-1)).toStrictEqual({
    title: "Chat",
    body: "Grace\nLunch?",
    silent: true,
    shown: true,
  });

  await tab(shell, CALENDAR_TITLE).click();
  await expect(tab(shell, CHAT_TITLE)).toHaveAttribute(
    "aria-selected",
    "false"
  );
  await clickNotification(app, 1);
  await expect(tab(shell, CHAT_TITLE)).toHaveAttribute("aria-selected", "true");

  await moon.click();
  await expect(moon).toHaveAttribute("aria-pressed", "true");
  await notify("Held");
  await moon.click();
  await expect(moon).toHaveAttribute("aria-pressed", "false");

  await setOverride(app, "p0", "googleAppNotifications", false);
  await expect.poll(() => permission(chat)).toBe("denied");
  await notify("Off");

  await setOverride(app, "p0", "googleAppNotifications", true);
  await expect.poll(() => permission(chat)).toBe("granted");
  await notify("On again");

  await expect
    .poll(async () => {
      const all = await captured(app);

      return all.map(({ body }) => body);
    })
    .toStrictEqual([
      "Ada\nAre you there?",
      "Grace\nLunch?",
      "On again\nLunch?",
    ]);
});

test("Do Not Disturb holds a Google app's notifications, and with the profile's switch off its page reads them denied and shows none, at once and without a restart", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell, calendar } = await launch(
    launchApp,
    userDataDir,
    standIn
  );
  const moon = shell
    .getByRole("banner", { name: "Title bar" })
    .getByRole("button", { name: "Do Not Disturb" });
  const notify = (title: string) =>
    calendar.evaluate((text) => {
      // oxlint-disable-next-line no-new -- the page shows it by constructing it
      new Notification(text);
    }, title);
  const bodies = async () => {
    const all = await captured(app);

    return all.map(({ body }) => body);
  };

  await moon.click();
  await expect(moon).toHaveAttribute("aria-pressed", "true");
  await notify("Held");
  await moon.click();
  await expect(moon).toHaveAttribute("aria-pressed", "false");
  await notify("Shown");

  await expect.poll(bodies).toStrictEqual(["Shown"]);

  await setOverride(app, "p0", "googleAppNotifications", false);

  await expect.poll(() => permission(calendar)).toBe("denied");
  await expect(
    calendar.evaluate(async () => {
      const registration = Object.create(
        ServiceWorkerRegistration.prototype
      ) as ServiceWorkerRegistration;

      try {
        await registration.showNotification("Refused");

        return "shown";
      } catch (error) {
        return (error as Error).name;
      }
    })
  ).resolves.toBe("TypeError");
  await notify("Off");

  // The profile's own value wins over the app value every profile starts from.
  await setSetting(app, "googleAppNotifications", false);
  await setOverride(app, "p0", "googleAppNotifications", true);

  await expect.poll(() => permission(calendar)).toBe("granted");
  await notify("On again");

  await expect.poll(bodies).toStrictEqual(["Shown", "On again"]);
});

test("Calendar's page is muted, through a reload, a navigation, sleep and waking, and a move to its own window and back, and Meet's is not", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell, calendar } = await launch(
    launchApp,
    userDataDir,
    standIn
  );
  const calendarMuted = () => muted(app, standIn.calendarUrl);

  await expect.poll(calendarMuted).toStrictEqual([true]);

  await calendar.reload();
  expect(await calendarMuted()).toStrictEqual([true]);

  await calendar.getByRole("link", { name: "Next week" }).click();
  await expect(calendar).toHaveURL(new RegExp(`${NEXT_WEEK_PATH}$`, "u"));
  expect(await calendarMuted()).toStrictEqual([true]);

  await clickMenuItem(app, "tab.sleep");
  await expect(
    shell.getByRole("region", { name: `${CALENDAR_TITLE} is sleeping` })
  ).toBeVisible();
  expect(await calendarMuted()).toStrictEqual([]);
  await clickMenuItem(app, "tab.sleep");
  await expect.poll(calendarMuted).toStrictEqual([true]);

  await clickMenuItem(app, "tab.moveToNewWindow");
  await findTitlebar(app);
  await expect.poll(() => readOwnWindows(app)).toHaveLength(1);
  expect(await calendarMuted()).toStrictEqual([true]);
  await pressInPage(app, standIn.calendarUrl, KEYS.moveToMainWindow);
  await expect.poll(() => readOwnWindows(app)).toHaveLength(0);
  expect(await calendarMuted()).toStrictEqual([true]);

  // Named by its app until it loads, which the move to Calendar's own window
  // may have started by selecting it.
  await tab(shell, /^Meet(?: stand-in)?$/u).click();
  await findPage(app, standIn.meetUrl);
  await expect.poll(() => muted(app, standIn.meetUrl)).toStrictEqual([false]);
});
