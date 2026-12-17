import { readdir } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication } from "@playwright/test";
import { delay } from "es-toolkit";

import {
  expect,
  findPage,
  readSounds,
  readUnreadTotal,
  retitle,
  test,
  writeSettings,
  writeState,
} from "./lib/app.ts";
import type { StandIn, StandInMail } from "./lib/stand-in.ts";
import { ANY_SESSION, listing } from "./lib/stand-in.ts";

interface Captured {
  title: string;
  silent?: boolean;
}

/** Each notification captured, as its title and whether it was silent. */
const notifications = (app: ElectronApplication) =>
  app.evaluate(() =>
    (Reflect.get(globalThis, "meruTestNotifications") as Captured[])
      .map(({ title, silent }) => ({ title, silent }))
      .toSorted((a, b) => a.title.localeCompare(b.title))
  );

const sounds = readSounds;

const HOME = {
  profiles: [{ id: "p0", name: "Home" }],
  selectedProfileId: "p0",
};

/** Launches on one unread message, then brings `ids` as the inbox. */
const arrive = async (
  launchApp: () => Promise<ElectronApplication>,
  standIn: StandIn,
  ids: string[]
) => {
  standIn.setFeed(ANY_SESSION, listing("1"));

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);

  await expect.poll(() => readUnreadTotal(app)).toBe(1);

  standIn.setFeed(ANY_SESSION, listing(...ids));
  // What Gmail's tab does as mail comes, which pokes the poll.
  await gmail.evaluate((count) => {
    document.title = `Inbox (${count})`;
  }, ids.length);

  await expect.poll(() => readUnreadTotal(app)).toBe(ids.length);

  return app;
};

/**
 * Where the shell's page finds a bundled sound, read from the build the
 * suite packed, so it holds whatever name the build gave the file.
 */
const shellSound = async () => {
  const shellOut = path.join(import.meta.dirname, "..", "out", "e2e", "shell");
  const files = await readdir(shellOut, { recursive: true });
  const found = files.find((file) =>
    /(?:^|[/\\])welcome[^/\\]*\.wav$/u.test(file)
  );

  if (!found) {
    throw new Error(`No welcome sound in ${shellOut}`);
  }

  return found.split(path.sep).join("/");
};

test("the shell's page loads a bundled sound over the app's scheme, never playing it", async ({
  shell,
}) => {
  const src = await shellSound();
  // Loaded muted and never played, so nothing is heard.
  const loaded = await shell.evaluate((file) => {
    const { promise, resolve } = Promise.withResolvers<string>();
    const audio = new Audio(file);

    audio.muted = true;
    audio.addEventListener("canplaythrough", () => {
      resolve("canplaythrough");
    });
    audio.addEventListener("error", () => {
      resolve(`error: ${audio.error?.message ?? "unknown"}`);
    });

    return promise;
  }, src);

  expect(loaded).toBe("canplaythrough");
});

test("new mail asks for one sound, the chosen one at the chosen volume, and each notification is silent", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, HOME);
  await writeSettings(userDataDir, {
    notificationSound: "duet",
    notificationSoundVolume: 0.4,
  });

  const app = await arrive(launchApp, standIn, ["3", "2", "1"]);

  await expect
    .poll(() => notifications(app))
    .toStrictEqual([
      { title: "Sender 2", silent: true },
      { title: "Sender 3", silent: true },
    ]);
  expect(await sounds(app)).toStrictEqual([{ sound: "duet", volume: 0.4 }]);
});

test("mail Do Not Disturb holds asks for no sound", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, { ...HOME, doNotDisturb: { until: null } });
  await writeSettings(userDataDir, {});

  const app = await arrive(launchApp, standIn, ["2", "1"]);

  expect(await notifications(app)).toStrictEqual([]);
  expect(await sounds(app)).toStrictEqual([]);
});

test("with the system's sound, Meru plays none and the notification is not silent", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, HOME);
  await writeSettings(userDataDir, { notificationSound: "system" });

  const app = await arrive(launchApp, standIn, ["2", "1"]);

  await expect
    .poll(() => notifications(app))
    .toStrictEqual([{ title: "Sender 2", silent: false }]);
  expect(await sounds(app)).toStrictEqual([]);
});

const plain: StandInMail = {
  id: "1",
  subject: "Lunch",
  summary: "Are we still on?",
  senderName: "Ada",
  senderAddress: "ada@example.com",
};

const withCode: StandInMail = {
  id: "2",
  subject: "Your verification code",
  summary: "Use 493021 to finish signing in",
  senderName: "Example",
  senderAddress: "no-reply@example.com",
};

test("a verification code asks for the other notifications' sound, not new email's", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, HOME);
  await writeSettings(userDataDir, {
    notificationSound: "duet",
    otherNotificationSound: "glint",
    notificationSoundVolume: 0.4,
  });
  standIn.setFeed(ANY_SESSION, { unreadCount: 1, mail: [plain] });

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);

  await expect.poll(() => readUnreadTotal(app)).toBe(1);

  standIn.setFeed(ANY_SESSION, { unreadCount: 2, mail: [withCode, plain] });
  await retitle(gmail, "Inbox (2)");

  await expect
    .poll(() => notifications(app))
    .toStrictEqual([{ title: "Example", silent: true }]);
  expect(await sounds(app)).toStrictEqual([{ sound: "glint", volume: 0.4 }]);
});

/** The system's power event, as `powerMonitor` sends it. */
const emitPower = (app: ElectronApplication, event: "suspend" | "resume") =>
  app.evaluate(({ powerMonitor }, name) => {
    powerMonitor.emit(name);
  }, event);

/** Past the wait and the throttle of a poke from the page, in the suite's build. */
const PAST_A_POKE = 1500;

test("checks no mail and notifies nothing while the computer sleeps, takes the wake as a launch, and notifies mail that comes after it once", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, HOME);
  await writeSettings(userDataDir, {});
  standIn.setFeed(ANY_SESSION, listing("1"));

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);

  await expect.poll(() => readUnreadTotal(app)).toBe(1);

  // Asleep: mail comes and the page pokes, but no feed is read.
  await emitPower(app, "suspend");
  standIn.setFeed(ANY_SESSION, listing("2", "1"));
  await retitle(gmail, "Inbox (2)");
  await delay(PAST_A_POKE);

  expect(await readUnreadTotal(app)).toBe(1);

  // Awake: the count follows the wake's read, which notifies nothing.
  await emitPower(app, "resume");
  await expect.poll(() => readUnreadTotal(app)).toBe(2);

  expect([await notifications(app), await sounds(app)]).toStrictEqual([[], []]);

  // Mail that comes after it is notified, with its sound, once.
  standIn.setFeed(ANY_SESSION, listing("3", "2", "1"));
  await retitle(gmail, "Inbox (3)");
  await expect
    .poll(() => notifications(app))
    .toStrictEqual([{ title: "Sender 3", silent: true }]);
  await delay(PAST_A_POKE);

  expect([await notifications(app), await sounds(app)]).toStrictEqual([
    [{ title: "Sender 3", silent: true }],
    [{ sound: "welcome", volume: 1 }],
  ]);
});
