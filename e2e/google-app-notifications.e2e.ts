import type { ElectronApplication, Page } from "@playwright/test";

import { expect, findPage, readSounds, test, writeState } from "./lib/app.ts";
import type { StandIn } from "./lib/stand-in.ts";
import { CALENDAR_TITLE } from "./lib/stand-in.ts";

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

const tab = (shell: Page, title: string) =>
  shell.getByRole("tablist", { name: "Tabs" }).getByRole("tab", {
    name: title,
    exact: true,
  });

/** One profile with a Calendar and a Meet tab, Calendar selected. */
const launch = async (
  launchApp: () => Promise<ElectronApplication>,
  userDataDir: string,
  standIn: StandIn
) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p0",
        name: "Home",
        tabs: [
          { id: "c", app: "calendar", url: standIn.calendarUrl, title: "" },
          { id: "m", app: "meet", url: standIn.meetUrl, title: "" },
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

test("a Google app's notification shows as Meru's own, named by its app, Calendar's without Meru's sound and Meet's with it, and a click shows its tab", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell, calendar } = await launch(
    launchApp,
    userDataDir,
    standIn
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
  expect(await readSounds(app)).toStrictEqual([]);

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
  await expect
    .poll(async () => {
      const sounds = await readSounds(app);

      return sounds.map(({ sound }) => sound);
    })
    .toStrictEqual(["nod"]);

  await clickNotification(app, 1);

  await expect(tab(shell, CALENDAR_TITLE)).toHaveAttribute(
    "aria-selected",
    "true"
  );
});

test("Do Not Disturb holds a Google app's notifications, and with their switch off the page reads them denied and shows none", async ({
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

  await setSetting(app, "googleAppNotifications", false);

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

  await setSetting(app, "googleAppNotifications", true);

  await expect.poll(() => permission(calendar)).toBe("granted");
  await notify("On again");

  await expect.poll(bodies).toStrictEqual(["Shown", "On again"]);
});
