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
import {
  ANY_SESSION,
  arrivedNow,
  freshListing,
  listing,
  message,
} from "./lib/stand-in.ts";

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

  standIn.setFeed(ANY_SESSION, freshListing(...ids));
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

  standIn.setFeed(ANY_SESSION, {
    unreadCount: 2,
    mail: [arrivedNow(withCode), plain],
  });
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

/** Someone touches the computer now, as the suite's build reads idle time. */
const touch = (app: ElectronApplication) =>
  app.evaluate(() => {
    Reflect.set(globalThis, "meruTestInputAt", Date.now());
  });

/**
 * The suite's build believes input only two whole seconds after the hold's
 * trigger, and its hold sees the input at its next tick, a second apart.
 */
const AFTER_TRIGGER = 2000;
const NEXT_TICK = 1500;
const QUIET_PERIOD = 5000;

test("holds every sound from the computer's sleep until someone is back, and never sounds mail that came meanwhile", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, HOME);
  await writeSettings(userDataDir, {});

  const inbox = [message("1")];

  standIn.setFeed(ANY_SESSION, listing("1"));

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);

  await expect.poll(() => readUnreadTotal(app)).toBe(1);

  /** Brings one more message and waits for its notification. */
  const bring = async (mail: StandInMail) => {
    inbox.unshift(mail);
    standIn.setFeed(ANY_SESSION, {
      unreadCount: inbox.length,
      mail: [...inbox],
    });
    await retitle(gmail, `Inbox (${inbox.length})`);
    await expect.poll(() => notifications(app)).toHaveLength(inbox.length - 1);
  };

  // Asleep: notified, and no sound.
  await emitPower(app, "suspend");
  await bring(arrivedNow(message("2")));

  expect(await sounds(app)).toStrictEqual([]);

  // Awake past the hold's least length, but no one has touched it.
  await emitPower(app, "resume");
  await delay(AFTER_TRIGGER);
  await bring(arrivedNow(message("3")));

  expect(await sounds(app)).toStrictEqual([]);

  // Someone is back: the next mail sounds.
  await touch(app);
  await delay(NEXT_TICK);
  await bring(arrivedNow(message("4")));

  expect(await sounds(app)).toStrictEqual([{ sound: "welcome", volume: 1 }]);

  const heard = Date.now();

  // Mail that came while asleep, found once the person is back and the
  // quiet period is over, stays silent.
  await emitPower(app, "suspend");

  const asleep = new Date().toISOString();

  await emitPower(app, "resume");
  await delay(AFTER_TRIGGER);
  await touch(app);
  await delay(Math.max(NEXT_TICK, heard + QUIET_PERIOD - Date.now()));
  await bring({ ...message("5"), issued: asleep });

  expect(await sounds(app)).toHaveLength(1);

  // The hold had ended, so mail that came since sounds.
  await bring(arrivedNow(message("6")));

  expect(await sounds(app)).toHaveLength(2);
});
