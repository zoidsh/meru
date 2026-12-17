import { describe, expect, it } from "vitest";

import { GOOGLE_APP_CHANNELS } from "#contract/google-app.ts";
import type { SoundRequest } from "#contract/shell-sound.ts";
import { APPS } from "#core/apps.ts";
import { entitledSetting } from "#core/entitled-settings.ts";
import { recordInto, silentLog } from "#core/log.fake.ts";
import { createInitialSettings, readSetting } from "#core/settings.ts";
import type { Settings } from "#core/settings.ts";
import { STATE_VERSION, newProfile } from "#core/state.ts";
import type { DoNotDisturb, Profile, State } from "#core/state.ts";
import type { TabKey } from "#core/tabs.ts";
import type { Ipc, IpcSender } from "#platform/ipc.ts";
import type {
  NotificationContent,
  NotificationEvents,
  Notifier,
} from "#platform/notifications.ts";

import {
  createTabShower,
  serveGoogleAppNotifications,
} from "./google-app-notifications.ts";
import type { GoogleAppNotificationsDeps } from "./google-app-notifications.ts";
import { createSoundingNotifier } from "./notification-sounds.ts";
import { createSenderRegistry } from "./senders.ts";

const CALENDAR = "https://calendar.google.com";
const MEET = "https://meet.google.com";
const CHAT = "https://chat.google.com";

const CALENDAR_VIEW = 11;
const MEET_VIEW = 12;
const GMAIL_VIEW = 13;
const DRIVE_VIEW = 14;
const CALENDAR_WINDOW = 15;
const CHAT_VIEW = 16;

// Tuesday 17 November 2026, 14:00 by the local clock.
const NOW = new Date(2026, 10, 17, 14);

const tab = (id: string, app: string, url: string) => ({
  id,
  app,
  url,
  title: "",
});

const home = (): Profile => ({
  ...newProfile("p0", "Home"),
  tabs: [
    ...newProfile("p0", "Home").tabs,
    tab("c", "calendar", `${CALENDAR}/calendar/u/0/r`),
    tab("m", "meet", `${MEET}/`),
    tab("d", "drive", "https://drive.google.com/drive/my-drive"),
    tab("ch", "chat", `${CHAT}/app/home`),
  ],
});

interface Shown extends NotificationContent {
  events: NotificationEvents;
  closed: boolean;
}

const setup = ({
  free = false,
  profiles = [home()] as Profile[],
  doNotDisturb = undefined as DoNotDisturb | undefined,
  settings: changed = {} as Partial<Settings>,
} = {}) => {
  const shown: Shown[] = [];
  const played: SoundRequest[] = [];
  const logs: string[] = [];
  const clicked: TabKey[] = [];
  const settings: Settings = { ...createInitialSettings(), ...changed };
  const state: State = {
    version: STATE_VERSION,
    profiles,
    selectedProfileId: "p0",
    ...(doNotDisturb ? { doNotDisturb } : {}),
  };
  const listeners = new Map<
    string,
    (sender: IpcSender, payload: unknown) => void
  >();
  const ipc: Pick<Ipc, "on"> = {
    on: (channel, listener) => {
      listeners.set(channel, listener);
    },
  };
  const senders = createSenderRegistry();
  const calendarView = {
    role: "content-view",
    profileId: "p0",
    tabId: "c",
  } as const;
  let dropCalendar = senders.register(CALENDAR_VIEW, calendarView);

  senders.register(MEET_VIEW, {
    role: "content-view",
    profileId: "p0",
    tabId: "m",
  });
  senders.register(GMAIL_VIEW, {
    role: "content-view",
    profileId: "p0",
    tabId: "gmail",
  });
  senders.register(DRIVE_VIEW, {
    role: "content-view",
    profileId: "p0",
    tabId: "d",
  });
  senders.register(CHAT_VIEW, {
    role: "content-view",
    profileId: "p0",
    tabId: "ch",
  });
  senders.register(CALENDAR_WINDOW, {
    role: "child-window",
    profileId: "p0",
    tabId: "c",
  });

  let asleep = false;
  const notifier: Notifier = {
    show: (content, events) => {
      const notification: Shown = { ...content, events, closed: false };

      shown.push(notification);

      return {
        close: () => {
          notification.closed = true;
        },
      };
    },
  };
  const setting: GoogleAppNotificationsDeps["setting"] = (key, profileId) =>
    entitledSetting(
      key,
      readSetting(settings, key, "darwin", profileId),
      () => !free
    );

  serveGoogleAppNotifications({
    ipc,
    senders,
    apps: APPS,
    // The one every notification shares, as main wires it.
    notifier: createSoundingNotifier({
      notifier,
      setting,
      now: () => NOW,
      output: {
        quiet: false,
        play: (request) => {
          played.push(request);
        },
      },
      asleep: () => asleep,
      log: silentLog,
    }),
    setting,
    state: () => state,
    hasSubtitle: true,
    doNotDisturb: () => state.doNotDisturb,
    now: () => NOW,
    show: (key) => {
      clicked.push(key);
    },
    log: recordInto(logs),
  });

  const send = (
    payload: unknown,
    from: number = CALENDAR_VIEW,
    sender: Partial<IpcSender> = {}
  ) => {
    listeners.get(GOOGLE_APP_CHANNELS.notification)?.(
      {
        webContentsId: from,
        isMainFrame: true,
        origin: from === MEET_VIEW ? MEET : CALENDAR,
        ...sender,
      },
      payload
    );
  };

  /** Closes Calendar's view, and a later one gets its id, as ids may be. */
  const reopenCalendar = () => {
    dropCalendar();
    dropCalendar = senders.register(CALENDAR_VIEW, calendarView);
  };

  return {
    send,
    reopenCalendar,
    shown,
    played: () => played.map(({ sound }) => sound),
    clicked,
    logs,
    suspend: () => {
      asleep = true;
    },
  };
};

const REMINDER = {
  title: "Standup",
  body: "10:00 – 10:15",
  tag: "event-1",
  requireInteraction: true,
};

describe(serveGoogleAppNotifications, () => {
  it("shows no app's notification while the system sleeps, and plays nothing", () => {
    const { send, shown, played, suspend } = setup();

    suspend();
    send(REMINDER);
    send({ title: "Ada is asking to join" }, MEET_VIEW);

    expect([shown, played()]).toStrictEqual([[], []]);
  });

  it("shows Calendar's as its own, named by the app, kept until dismissed, with the other notifications' sound, its page being muted", () => {
    const { send, shown, played } = setup();

    send(REMINDER);

    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({
      title: "Calendar",
      body: "Standup\n10:00 – 10:15",
      timeoutType: "never",
      silent: true,
    });
    expect(played()).toStrictEqual(["nod"]);
  });

  it("plays the other notifications' sound with Meet's, and none for one the page asked to be silent", () => {
    const { send, shown, played } = setup();

    send({ title: "Ada is asking to join" }, MEET_VIEW);

    expect(shown[0]).toMatchObject({ title: "Meet", silent: true });
    expect(shown[0]).not.toHaveProperty("timeoutType");
    expect(played()).toStrictEqual(["nod"]);

    const quiet = setup();

    quiet.send({ title: "Ada is asking to join", silent: true }, MEET_VIEW);

    expect(quiet.shown).toHaveLength(1);
    expect(quiet.played()).toStrictEqual([]);
  });

  it("names the profile in the subtitle with two or more profiles", () => {
    const { send, shown } = setup({
      profiles: [home(), newProfile("p1", "Work")],
    });

    send(REMINDER);

    expect(shown[0]).toMatchObject({ title: "Calendar", subtitle: "Home" });
  });

  it("puts one with the same tag from the same page in the earlier one's place, and keeps another tag's", () => {
    const { send, shown } = setup();

    send(REMINDER);
    send({ ...REMINDER, tag: "event-2" });
    send({ ...REMINDER, body: "Now" });

    expect(shown.map(({ body, closed }) => [body, closed])).toStrictEqual([
      ["Standup\n10:00 – 10:15", true],
      ["Standup\n10:00 – 10:15", false],
      ["Standup\nNow", false],
    ]);
  });

  it("leaves another page's of the same tag in place, and a closed page's", () => {
    const { send, reopenCalendar, shown } = setup();

    send(REMINDER);
    send(REMINDER, MEET_VIEW);
    reopenCalendar();
    send(REMINDER);

    expect(shown.map(({ title, closed }) => [title, closed])).toStrictEqual([
      ["Calendar", false],
      ["Meet", false],
      ["Calendar", false],
    ]);
  });

  it("shows its tab when clicked", () => {
    const { send, shown, clicked } = setup();

    send(REMINDER);
    shown[0]?.events.onClick();

    expect(clicked).toStrictEqual([{ profileId: "p0", tabId: "c" }]);
  });

  it("is held while Do Not Disturb is on, or in the profile's quiet hours, or with its switch off, and logs nothing of its text", () => {
    for (const held of [
      setup({ doNotDisturb: { until: null } }),
      setup({
        settings: { quietHours: [{ start: "13:00", end: "15:00" }] },
      }),
      setup({ settings: { googleAppNotifications: false } }),
    ]) {
      held.send(REMINDER);

      expect(held.shown).toStrictEqual([]);
      expect(held.logs.join("\n")).not.toContain("Standup");
    }
  });

  it("reads the switch of the page's profile, its own value before the app value every profile starts from", () => {
    const offHere = setup({
      settings: {
        googleAppNotifications: true,
        profiles: { p0: { googleAppNotifications: false } },
      },
    });
    const onHere = setup({
      settings: {
        googleAppNotifications: false,
        profiles: { p0: { googleAppNotifications: true } },
      },
    });
    const offElsewhere = setup({
      settings: {
        googleAppNotifications: true,
        profiles: { p1: { googleAppNotifications: false } },
      },
    });

    for (const each of [offHere, onHere, offElsewhere]) {
      each.send(REMINDER);
    }

    expect(
      [offHere, onHere, offElsewhere].map((each) => each.shown.length)
    ).toStrictEqual([0, 1, 1]);
  });

  it("shows none on the free version, whatever the switch holds", () => {
    const { send, shown, logs } = setup({ free: true });

    send(REMINDER);

    expect(shown).toStrictEqual([]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(
      /^google-app-notification-held app=calendar .*reason=off$/u
    );
  });

  it("refuses Gmail's view, an app not given notifications, a window, a frame inside the page and another origin", () => {
    const { send, shown, logs } = setup();

    send(REMINDER, GMAIL_VIEW, { origin: "https://mail.google.com" });
    send(REMINDER, DRIVE_VIEW, { origin: "https://drive.google.com" });
    send(REMINDER, CALENDAR_WINDOW);
    send(REMINDER, CALENDAR_VIEW, { isMainFrame: false });
    send(REMINDER, CALENDAR_VIEW, { origin: "https://evil.example" });
    send(REMINDER, CALENDAR_VIEW, { origin: undefined });

    expect(shown).toStrictEqual([]);
    expect(logs).toHaveLength(6);
    expect(
      logs.every((line) => line.startsWith("google-app-notification-refused"))
    ).toBeTruthy();
  });

  it("shows Chat's from its tab's top frame, named Chat with the page's silence kept, and refuses a frame inside it, Meet's call frame in it and Chat's frame in a Gmail tab", () => {
    const { send, shown, played, logs } = setup();
    const message = { title: "Ada", body: "Lunch?", silent: true };

    send(message, CHAT_VIEW, { origin: CHAT, isMainFrame: false });
    send(message, CHAT_VIEW, { origin: MEET, isMainFrame: false });
    send(message, GMAIL_VIEW, { origin: CHAT, isMainFrame: false });
    send(message, CHAT_VIEW, { origin: CHAT });

    expect([
      shown.map(({ title, body }) => [title, body]),
      played(),
      logs.map((line) => line.split(" ", 1)[0]),
    ]).toStrictEqual([
      [["Chat", "Ada\nLunch?"]],
      [],
      [
        "google-app-notification-refused",
        "google-app-notification-refused",
        "google-app-notification-refused",
        "google-app-notification-shown",
      ],
    ]);
  });

  it("refuses a message that is not a notification's", () => {
    const { send, shown } = setup();

    send({ title: 1 });
    send({ ...REMINDER, icon: "https://example.com/icon.png" });
    send({ title: "x".repeat(5000) });

    expect(shown).toStrictEqual([]);
  });
});

/** Home with its Calendar tab in a window of its own. */
const inOwnWindow = (profile: Profile): Profile => ({
  ...profile,
  tabs: profile.tabs.map((entry) =>
    "id" in entry && entry.id === "c" ? { ...entry, ownWindow: true } : entry
  ),
});

const shower = ({ profiles = [home()] as Profile[] } = {}) => {
  const done: string[] = [];
  const state: State = {
    version: STATE_VERSION,
    profiles,
    selectedProfileId: "p0",
  };
  const show = createTabShower({
    state: () => state,
    showOwnWindow: () => {
      done.push("own window");
    },
    selectTab: ({ tabId }) => {
      done.push(`tab ${tabId}`);

      return Promise.resolve();
    },
    selectProfile: (profileId) => {
      done.push(`profile ${profileId}`);

      return Promise.resolve();
    },
    closeInbox: () => {
      done.push("inbox closed");
    },
    revealMainWindow: () => {
      done.push("main window");
    },
    log: recordInto([]),
  });

  return { show, done };
};

describe(createTabShower, () => {
  it("selects the tab and its profile, closes the inbox and brings the main window forward", async () => {
    const { show, done } = shower();

    await show({ profileId: "p0", tabId: "c" });

    expect(done).toStrictEqual([
      "tab c",
      "profile p0",
      "inbox closed",
      "main window",
    ]);
  });

  it("brings forward the tab's own window when it lives in one", async () => {
    const { show, done } = shower({ profiles: [inOwnWindow(home())] });

    await show({ profileId: "p0", tabId: "c" });

    expect(done).toStrictEqual(["own window"]);
  });

  it("shows a tab of a profile put to sleep since in the main window, where its own window went", async () => {
    // Sleep takes the tab out of its own window in state, its window closed.
    const { show, done } = shower({
      profiles: [{ ...home(), asleep: true }],
    });

    await show({ profileId: "p0", tabId: "c" });

    expect(done).toStrictEqual([
      "tab c",
      "profile p0",
      "inbox closed",
      "main window",
    ]);
  });

  it("shows nothing for a tab closed or a profile turned off since", async () => {
    const closed = shower();

    await closed.show({ profileId: "p0", tabId: "gone" });

    expect(closed.done).toStrictEqual([]);

    const off = shower({
      profiles: [home(), { ...home(), id: "p1", disabled: true }],
    });

    await off.show({ profileId: "p1", tabId: "c" });

    expect(off.done).toStrictEqual([]);
  });
});
