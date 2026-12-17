import { delay } from "es-toolkit";
import { describe, expect, it } from "vitest";

import type { SoundRequest } from "#contract/shell-sound.ts";
import { entitledSetting } from "#core/entitled-settings.ts";
import type { FeedEntry, FeedOutcome } from "#core/feed.ts";
import { recordInto, silentLog } from "#core/log.fake.ts";
import type { MailAction } from "#core/mail-actions.ts";
import {
  createInitialSettings,
  readSetting,
  writeOverride,
} from "#core/settings.ts";
import type {
  OverridableSettingKey,
  SettingKey,
  SettingValue,
  Settings,
} from "#core/settings.ts";
import { newProfile } from "#core/state.ts";
import type { State } from "#core/state.ts";
import type {
  NotificationContent,
  NotificationEvents,
  Notifier,
} from "#platform/notifications.ts";
import { createFakePower } from "#platform/power.fake.ts";

import { createSoundingNotifier } from "./notification-sounds.ts";
import { createMailNotifications } from "./notifications.ts";
import type { MailNotificationsDeps } from "./notifications.ts";
import { createSleep } from "./sleep.ts";

const INBOX = "https://mail.google.com/mail/u/0";

const CODE = "493021";

/** The subject the fake extractor finds a code under, in the summary. */
const CODE_SUBJECT = "Your verification code";

const entry = (id: string, link = `${INBOX}?message_id=${id}`): FeedEntry => ({
  id,
  link,
  subject: `Subject ${id}`,
  summary: `Summary ${id}`,
  senderName: `Sender ${id}`,
  senderAddress: `${id}@example.com`,
  contributors: [],
  issued: 0,
});

const feed = (...entries: FeedEntry[]): FeedOutcome => ({
  kind: "feed",
  feed: { unreadCount: entries.length, entries },
});

/** A feed whose title names `address`. */
const feedOf = (address: string, ...entries: FeedEntry[]): FeedOutcome => ({
  kind: "feed",
  feed: { unreadCount: entries.length, entries, address },
});

const one: State = {
  version: 1,
  profiles: [newProfile("a", "Default")],
  selectedProfileId: "a",
};

const two: State = {
  ...one,
  profiles: [newProfile("a", "Default"), newProfile("b", "Work")],
};

interface Shown extends NotificationContent {
  events: NotificationEvents;
  closed: boolean;
}

const setup = ({
  state = one,
  hasSubtitle = true,
  // Tuesday 17 November 2026, 14:00 by the local clock.
  now = new Date(2026, 10, 17, 14),
  doNotDisturb: holding = undefined as State["doNotDisturb"],
  important = (): Promise<ReadonlySet<string> | null> => Promise.resolve(null),
  copies = true,
  supported = true,
  quiet = false,
  free = false,
} = {}) => {
  let copying = copies;
  let writing: PromiseWithResolvers<void> | undefined;
  const copied: string[] = [];
  const shown: Shown[] = [];
  const logs: string[] = [];
  let doNotDisturb = holding;
  const askedImportant: string[] = [];
  const opened: [string, string][] = [];
  const acted: [string, MailAction, string][] = [];
  let settings: Settings = createInitialSettings();
  const played: SoundRequest[] = [];
  let clock = now;
  let showing = supported;
  let current = state;
  const notifier: Notifier = {
    show: (content, events) => {
      if (!showing) {
        return;
      }

      const notification: Shown = { ...content, events, closed: false };

      shown.push(notification);

      return {
        close: () => {
          notification.closed = true;
          events.onGone();
        },
      };
    },
  };
  // As the settings store reads them, the free version's included.
  const setting: MailNotificationsDeps["setting"] = (key, profileId) =>
    entitledSetting(
      key,
      readSetting(settings, key, "darwin", profileId),
      () => !free
    );
  const system = createFakePower();
  const sleep = createSleep({
    power: system.power,
    now: () => clock.getTime(),
    log: silentLog,
  });
  const notifications = createMailNotifications({
    notifier: createSoundingNotifier({
      notifier,
      setting,
      now: () => clock,
      output: {
        quiet,
        play: (request) => {
          played.push(request);
        },
      },
      asleep: sleep.asleep,
      log: silentLog,
    }),
    clipboard: {
      writeText: async (text) => {
        await writing?.promise;

        if (!copying) {
          throw new Error(`Not written: ${text}`);
        }

        copied.push(text);
      },
    },
    // Fixed, so these tests prove the path and not the extractor.
    extractCode: ([subject, summary]) =>
      subject === CODE_SUBJECT ? /\d{6}/u.exec(summary ?? "")?.[0] : undefined,
    setting,
    state: () => current,
    hasSubtitle,
    inbox: INBOX,
    open: (profileId, url) => {
      opened.push([profileId, url]);
    },
    act: (profileId, action, messageId) => {
      acted.push([profileId, action, messageId]);
    },
    doNotDisturb: () => doNotDisturb,
    now: () => clock,
    important: (profileId) => {
      askedImportant.push(profileId);

      return important();
    },
    sleep,
    log: recordInto(logs, { profiles: () => [{ id: "a", tabs: [] }] }),
  });

  return {
    notifications,
    copied,
    allowCopies: () => {
      copying = true;
    },
    /** Holds every write until the returned function lets them land. */
    holdCopies: () => {
      writing = Promise.withResolvers();

      return writing.resolve;
    },
    shown,
    played,
    /** From now on the system shows notifications. */
    support: () => {
      showing = true;
    },
    /** Moves the clock on by `milliseconds`. */
    /** The clock, in milliseconds since the epoch. */
    now: () => clock.getTime(),
    advance: (milliseconds: number) => {
      clock = new Date(clock.getTime() + milliseconds);
    },
    opened,
    acted,
    logs,
    askedImportant,
    switchDoNotDisturb: (next: State["doNotDisturb"]) => {
      doNotDisturb = next;
    },
    set: (key: SettingKey, value: unknown) => {
      settings = { ...settings, [key]: value };
    },
    override: <Key extends OverridableSettingKey>(
      profileId: string,
      key: Key,
      value: SettingValue<Key>
    ) => {
      settings = writeOverride(settings, profileId, key, value);
    },
    setState: (next: State) => {
      current = next;
      notifications.follow(next);
    },
    /** The system's power events, as `createSleep` hears them. */
    suspend: system.suspend,
    resume: system.resume,
  };
};

describe(createMailNotifications, () => {
  it("notifies a message that arrives after the first poll, once", () => {
    const { notifications, shown } = setup();

    notifications.polled("a", feed(entry("1")));
    notifications.polled("a", feed(entry("2"), entry("1")));
    notifications.polled("a", feed(entry("2"), entry("1")));

    expect(shown).toStrictEqual([
      expect.objectContaining({
        title: "Sender 2",
        body: "Subject 2\nSummary 2",
      }),
    ]);
    expect(shown[0]).not.toHaveProperty("subtitle");
  });

  it("only records the first feed of the whole inbox after Primary's, and still notifies Primary's new mail after the whole inbox's", () => {
    const { notifications, shown } = setup();

    notifications.polled("a", feed(entry("1")), "^sq_ig_i_personal");
    // The whole inbox lists Promotions too, which is no new mail.
    notifications.polled("a", feed(entry("3"), entry("2"), entry("1")));
    notifications.polled("a", feed(entry("3"), entry("2"), entry("1")));

    expect(shown).toStrictEqual([]);

    notifications.polled(
      "a",
      feed(entry("4"), entry("3"), entry("2"), entry("1"))
    );

    expect(shown).toStrictEqual([
      expect.objectContaining({ title: "Sender 4" }),
    ]);

    // A Primary feed lists nothing the whole inbox did not, so what is new
    // in it is new mail, as after a poll that found no Primary feed.
    notifications.polled(
      "a",
      feed(entry("5"), entry("4"), entry("1")),
      "^sq_ig_i_personal"
    );

    expect(shown.map((notification) => notification.title)).toStrictEqual([
      "Sender 4",
      "Sender 5",
    ]);
  });

  it("keeps Primary's mail seen through a whole inbox's feed that does not list it, so Primary read again notifies none of it", () => {
    const { notifications, shown } = setup();
    const others = Array.from({ length: 20 }, (_, index) => entry(`o${index}`));

    notifications.polled(
      "a",
      feed(entry("p2"), entry("p1")),
      "^sq_ig_i_personal"
    );
    notifications.polled("a", feed(...others));
    notifications.polled(
      "a",
      feed(entry("p2"), entry("p1")),
      "^sq_ig_i_personal"
    );

    expect(shown).toStrictEqual([]);
  });

  it("keeps what it saw through a failed poll of another label", () => {
    const { notifications, shown } = setup();

    notifications.polled("a", feed(entry("1")), "^sq_ig_i_personal");
    notifications.polled("a", { kind: "failed", reason: "HTTP 500" });
    notifications.polled(
      "a",
      feed(entry("2"), entry("1")),
      "^sq_ig_i_personal"
    );

    expect(shown).toStrictEqual([
      expect.objectContaining({ title: "Sender 2" }),
    ]);
  });

  it("names the profile when there is more than one, as the system can", () => {
    const mac = setup({ state: two });
    const elsewhere = setup({ state: two, hasSubtitle: false });

    for (const { notifications } of [mac, elsewhere]) {
      notifications.polled("b", feed());
      notifications.polled("b", feed(entry("1")));
    }

    expect(mac.shown[0]).toMatchObject({ title: "Sender 1", subtitle: "Work" });
    expect(elsewhere.shown[0]).toMatchObject({
      title: "Sender 1",
      body: "Work\nSubject 1\nSummary 1",
    });
  });

  it("names no profile when the only other one is turned off", () => {
    const app = setup({
      state: {
        ...two,
        profiles: [
          newProfile("a", "Default"),
          { ...newProfile("b", "Work"), disabled: true },
        ],
      },
    });

    app.notifications.polled("a", feed());
    app.notifications.polled("a", feed(entry("1")));

    expect([app.shown[0]?.title, app.shown[0]?.subtitle]).toStrictEqual([
      "Sender 1",
      undefined,
    ]);
  });

  it("shows none while off, still recording what was seen", () => {
    const { notifications, shown, set } = setup();

    set("notifications", false);
    notifications.polled("a", feed());
    notifications.polled("a", feed(entry("1")));

    expect(shown).toHaveLength(0);

    set("notifications", true);
    notifications.polled("a", feed(entry("2"), entry("1")));

    expect(shown.map((notification) => notification.title)).toStrictEqual([
      "Sender 2",
    ]);
  });

  it("reads which parts to show as each notification is made", () => {
    const { notifications, shown, set } = setup();

    notifications.polled("a", feed());
    set("notificationSender", false);
    set("notificationSummary", false);
    notifications.polled("a", feed(entry("1")));

    expect(shown[0]).toMatchObject({ title: "New message", body: "Subject 1" });
  });

  it("tells more than three at once as one, translated and counted", () => {
    const { notifications, shown } = setup();

    notifications.polled("a", feed());
    notifications.polled(
      "a",
      feed(entry("4"), entry("3"), entry("2"), entry("1"))
    );

    expect(shown).toStrictEqual([
      expect.objectContaining({ title: "4 new messages", body: "" }),
    ]);
  });

  it("opens the message a click is on in its profile, and the inbox for a link elsewhere or many", () => {
    const { notifications, shown, opened } = setup({ state: two });

    notifications.polled("b", feed());
    notifications.polled("b", feed(entry("1")));
    notifications.polled(
      "b",
      feed(entry("2", "https://example.com/?message_id=2"), entry("1"))
    );
    notifications.polled(
      "b",
      feed(entry("6"), entry("5"), entry("4"), entry("3"), entry("2"))
    );

    for (const notification of shown) {
      notification.events.onClick();
    }

    expect(opened).toStrictEqual([
      ["b", `${INBOX}?message_id=1`],
      ["b", INBOX],
      ["b", INBOX],
    ]);
  });

  it("offers v3's four actions on one message, and none on many", () => {
    const { notifications, shown } = setup();

    notifications.polled("a", feed());
    notifications.polled("a", feed(entry("1")));
    notifications.polled(
      "a",
      feed(entry("5"), entry("4"), entry("3"), entry("2"), entry("1"))
    );

    expect(shown.map((notification) => notification.actions)).toStrictEqual([
      ["Archive", "Mark as Read", "Delete", "Mark as Spam"],
      undefined,
    ]);
  });

  it("runs the pressed action on its message in its profile, opening nothing", () => {
    const { notifications, shown, opened, acted } = setup({ state: two });

    notifications.polled("b", feed());
    notifications.polled("b", feed(entry("2"), entry("1")));

    for (const [index, notification] of shown.entries()) {
      notification.events.onAction?.(index === 0 ? 3 : 1);
    }

    expect(acted).toStrictEqual([
      ["b", "markAsSpam", "1"],
      ["b", "markAsRead", "2"],
    ]);
    expect(opened).toStrictEqual([]);
  });

  it("closes a removed profile's notifications and forgets what it saw", () => {
    const { notifications, shown, setState } = setup({ state: two });

    notifications.polled("a", feed());
    notifications.polled("b", feed());
    notifications.polled("a", feed(entry("1")));
    notifications.polled("b", feed(entry("2")));
    setState(one);

    expect(shown.map((notification) => notification.closed)).toStrictEqual([
      false,
      true,
    ]);

    notifications.polled("b", feed(entry("3"), entry("2")));
    setState(two);
    notifications.polled("b", feed(entry("3"), entry("2")));

    expect(shown).toHaveLength(2);
  });

  it("closes the notifications of a profile whose mail is no longer checked, and only records its first feed once checked again", () => {
    const { notifications, shown, setState } = setup({ state: two });
    const unchecked = {
      ...two,
      profiles: two.profiles.map((profile) =>
        profile.id === "b" ? { ...profile, checkMail: false } : profile
      ),
    };

    notifications.polled("b", feed());
    notifications.polled("b", feed(entry("2")));
    setState(unchecked);

    const closed = shown.map((notification) => notification.closed);

    setState(two);
    notifications.polled("b", feed(entry("3"), entry("2")));

    expect([closed, shown.length]).toStrictEqual([[true], 1]);
  });

  it("notifies nothing of another account's feed, codes included, logging the profile alone, then notifies its new mail", async () => {
    const { notifications, shown, logs } = setup();

    await notifications.polled("a", feedOf("a@example.com", entry("1")));
    await notifications.polled(
      "a",
      feedOf("b@example.com", codeEntry("3"), entry("2"))
    );
    await settle();

    expect([shown, logs]).toStrictEqual([
      [],
      ['mail-account-changed profile="profile 1"'],
    ]);

    await notifications.polled(
      "a",
      feedOf("b@example.com", entry("4"), codeEntry("3"), entry("2"))
    );

    expect(titles(shown)).toStrictEqual(["Sender 4"]);
  });
});

const titles = (shown: Shown[]) =>
  shown.map((notification) => notification.title);

describe("what holds a new mail notification", () => {
  it("holds mail while Do Not Disturb is on, for good, and logs only why", async () => {
    const app = setup({ doNotDisturb: { until: null } });

    await app.notifications.polled("a", feed());
    await app.notifications.polled("a", feed(entry("1")));

    expect(app.shown).toStrictEqual([]);
    expect(app.logs).toStrictEqual([
      'mail-notifications-held profile="profile 1" count=1 reason=doNotDisturb',
    ]);
  });

  it("notifies again once Do Not Disturb has ended, never the mail it held", async () => {
    const now = new Date(2026, 10, 17, 14);
    const app = setup({ now, doNotDisturb: { until: now.getTime() } });

    await app.notifications.polled("a", feed());
    await app.notifications.polled("a", feed(entry("1")));

    expect(titles(app.shown)).toStrictEqual(["Sender 1"]);
  });

  it("holds mail in quiet hours and asks nothing of the Important feed then", async () => {
    const app = setup({ important: () => Promise.resolve(new Set(["1"])) });

    app.set("notificationImportantOnly", true);
    app.set("quietHours", [{ start: "13:00", end: "15:00" }]);
    await app.notifications.polled("a", feed());
    await app.notifications.polled("a", feed(entry("1")));

    expect(app.shown).toStrictEqual([]);
    expect(app.askedImportant).toStrictEqual([]);
    expect(app.logs).toStrictEqual([
      'mail-notifications-held profile="profile 1" count=1 reason=quietHours',
    ]);
  });

  it("notifies only what the Important feed lists too, and counts only that", async () => {
    const app = setup({
      important: () => Promise.resolve(new Set(["2", "5", "6", "7", "x"])),
    });

    app.set("notificationImportantOnly", true);
    await app.notifications.polled("a", feed());

    expect(app.askedImportant).toStrictEqual([]);

    await app.notifications.polled("a", feed(entry("2"), entry("1")));
    await app.notifications.polled(
      "a",
      feed(entry("7"), entry("6"), entry("5"), entry("4"), entry("3"))
    );

    expect(titles(app.shown)).toStrictEqual([
      "Sender 2",
      "Sender 5",
      "Sender 6",
      "Sender 7",
    ]);
    expect(app.askedImportant).toStrictEqual(["a", "a"]);
  });

  it("notifies nothing when the Important feed is empty", async () => {
    const app = setup({ important: () => Promise.resolve(new Set()) });

    app.set("notificationImportantOnly", true);
    await app.notifications.polled("a", feed());
    await app.notifications.polled("a", feed(entry("1")));

    expect(app.shown).toStrictEqual([]);
  });

  it("notifies every new message when the Important feed fails, rather than lose one", async () => {
    const app = setup();

    app.set("notificationImportantOnly", true);
    await app.notifications.polled("a", feed());
    await app.notifications.polled("a", feed(entry("2"), entry("1")));

    expect(titles(app.shown)).toStrictEqual(["Sender 1", "Sender 2"]);
    expect(app.logs).toStrictEqual([
      'important-feed-unread profile="profile 1"',
    ]);
  });

  it("holds what Do Not Disturb, switched on while the Important feed was read, holds", async () => {
    const answer = Promise.withResolvers<ReadonlySet<string>>();
    const app = setup({ important: () => answer.promise });

    app.set("notificationImportantOnly", true);
    await app.notifications.polled("a", feed());

    const polled = app.notifications.polled("a", feed(entry("1")));

    app.switchDoNotDisturb({ until: null });
    answer.resolve(new Set(["1"]));
    await polled;

    expect(app.shown).toStrictEqual([]);
    expect(app.logs).toStrictEqual([
      'mail-notifications-held profile="profile 1" count=1 reason=doNotDisturb',
    ]);
  });

  it("shows nothing for a profile removed while the Important feed was read", async () => {
    const answer = Promise.withResolvers<ReadonlySet<string>>();
    const app = setup({ important: () => answer.promise });

    app.set("notificationImportantOnly", true);
    await app.notifications.polled("a", feed());

    const polled = app.notifications.polled("a", feed(entry("1")));

    app.setState({ ...one, profiles: [newProfile("z", "Other")] });
    answer.resolve(new Set(["1"]));
    await polled;

    expect(app.shown).toStrictEqual([]);
  });

  it("shows nothing for a profile whose Check mail went off while the Important feed was read", async () => {
    const answer = Promise.withResolvers<ReadonlySet<string>>();
    const app = setup({ important: () => answer.promise });

    app.set("notificationImportantOnly", true);
    await app.notifications.polled("a", feed());

    const polled = app.notifications.polled("a", feed(entry("1")));

    app.setState({
      ...one,
      profiles: one.profiles.map((profile) => ({
        ...profile,
        checkMail: false,
      })),
    });
    answer.resolve(new Set(["1"]));
    await polled;

    expect(app.shown).toStrictEqual([]);
  });
});

/** A message the fake extractor reads `CODE` from. */
const codeEntry = (id: string): FeedEntry => ({
  ...entry(id),
  subject: CODE_SUBJECT,
  summary: `Use ${CODE} to finish signing in`,
});

/** Lets a copy, which settles after the call that starts it, land. */
const settle = () => delay(0);

/** Polls once to see the feed, then brings `entries` as new. */
const arrive = async (
  app: ReturnType<typeof setup>,
  ...entries: FeedEntry[]
) => {
  await app.notifications.polled("a", feed());
  await app.notifications.polled("a", feed(...entries));
  await settle();
};

const content = (shown: Shown[]) =>
  shown.map(({ title, subtitle, body, actions }) => ({
    title,
    ...(subtitle === undefined ? {} : { subtitle }),
    body,
    actions,
  }));

describe("verification codes", () => {
  it("shows the code with a Copy button and copies nothing, touching no mail, until it is pressed", async () => {
    const app = setup();

    app.set("verificationCodeAfterCopy", "markRead");
    await arrive(app, codeEntry("1"));

    expect(content(app.shown)).toStrictEqual([
      {
        title: "Sender 1",
        body: `Verification code ${CODE}`,
        actions: ["Copy"],
      },
    ]);
    expect([app.copied, app.acted]).toStrictEqual([[], []]);

    app.shown[0]?.events.onAction?.(0);
    await settle();

    expect(app.copied).toStrictEqual([CODE]);
    expect(app.acted).toStrictEqual([["a", "markAsRead", "1"]]);
    expect(app.opened).toStrictEqual([]);
  });

  it("copies on a body click too, and opens the message", async () => {
    const app = setup();

    await arrive(app, codeEntry("1"));
    app.shown[0]?.events.onClick();
    await settle();

    expect(app.copied).toStrictEqual([CODE]);
    expect(app.opened).toStrictEqual([["a", `${INBOX}?message_id=1`]]);
    expect(app.acted).toStrictEqual([]);
  });

  it("copies as it shows in immediately mode, and the mail follows the copy", async () => {
    const app = setup();

    app.set("verificationCodeCopyMode", "immediately");
    app.set("verificationCodeAfterCopy", "markRead");
    await arrive(app, codeEntry("1"));

    expect(content(app.shown)).toStrictEqual([
      {
        title: "Sender 1",
        body: `Copied verification code ${CODE}`,
        actions: undefined,
      },
    ]);
    expect(app.copied).toStrictEqual([CODE]);
    expect(app.acted).toStrictEqual([["a", "markAsRead", "1"]]);

    app.shown[0]?.events.onClick();

    expect(app.opened).toStrictEqual([["a", `${INBOX}?message_id=1`]]);
    expect(app.copied).toStrictEqual([CODE]);
  });

  it("when the copy as it arrives fails, touches no mail, logs no code and offers Copy instead", async () => {
    const app = setup({ copies: false });

    app.set("verificationCodeCopyMode", "immediately");
    app.set("verificationCodeAfterCopy", "trash");
    await arrive(app, codeEntry("1"));

    expect(content(app.shown)).toStrictEqual([
      {
        title: "Sender 1",
        body: `Verification code ${CODE}`,
        actions: ["Copy"],
      },
    ]);
    expect(app.acted).toStrictEqual([]);
    expect(app.logs).toStrictEqual([
      'verification-code-found profile="profile 1" copy=now',
      'verification-code-copy-failed profile="profile 1"',
    ]);

    app.allowCopies();
    app.shown[0]?.events.onAction?.(0);
    await settle();

    expect([app.copied, app.acted]).toStrictEqual([
      [CODE],
      [["a", "delete", "1"]],
    ]);
  });

  it("copies and moves the mail once, however often it is asked", async () => {
    const app = setup();

    app.set("verificationCodeAfterCopy", "trash");
    await arrive(app, codeEntry("1"));
    app.shown[0]?.events.onAction?.(0);
    app.shown[0]?.events.onClick();
    await settle();

    expect([app.copied, app.acted]).toStrictEqual([
      [CODE],
      [["a", "delete", "1"]],
    ]);
    expect(app.opened).toStrictEqual([["a", `${INBOX}?message_id=1`]]);
  });

  it("copies once while a copy is still being written, after it lands, and again after one fails", async () => {
    const app = setup({ copies: false });

    app.set("verificationCodeAfterCopy", "trash");
    await arrive(app, codeEntry("1"));

    const press = () => app.shown[0]?.events.onAction?.(0);

    press();
    await settle();

    expect([app.copied, app.acted]).toStrictEqual([[], []]);

    app.allowCopies();

    const land = app.holdCopies();

    press();
    press();
    land();
    await settle();
    press();
    await settle();

    expect([app.copied, app.acted]).toStrictEqual([
      [CODE],
      [["a", "delete", "1"]],
    ]);
  });

  it("touches no mail and shows nothing for a profile removed while the code was copied as it arrived", async () => {
    const app = setup({ state: two });

    app.set("verificationCodeCopyMode", "immediately");
    app.set("verificationCodeAfterCopy", "markRead");
    await app.notifications.polled("b", feed());

    const land = app.holdCopies();

    await app.notifications.polled("b", feed(codeEntry("1")));
    app.setState(one);
    land();
    await settle();

    expect([app.copied, app.acted, app.shown]).toStrictEqual([[CODE], [], []]);
  });

  it("shows through every hold while the mail beside it is held", async () => {
    const app = setup({
      doNotDisturb: { until: null },
      important: () => Promise.resolve(new Set()),
    });

    app.set("notifications", false);
    app.set("quietHours", [{ start: "00:00", end: "00:00" }]);
    app.set("notificationImportantOnly", true);
    await arrive(app, entry("2"), codeEntry("1"));

    expect(titles(app.shown)).toStrictEqual(["Sender 1"]);
    expect(app.logs).toStrictEqual([
      'verification-code-found profile="profile 1" copy=when-asked',
      'mail-notifications-held profile="profile 1" count=1 reason=off',
    ]);
  });

  it("is held by Do Not Disturb with Show during Do Not Disturb off, neither shown nor copied as it arrives", async () => {
    const app = setup({ doNotDisturb: { until: null } });

    app.set("verificationCodesDuringDoNotDisturb", false);
    app.set("verificationCodeCopyMode", "immediately");
    app.set("verificationCodeAfterCopy", "trash");
    await arrive(app, codeEntry("1"));

    expect([app.shown, app.copied, app.acted, app.played]).toStrictEqual([
      [],
      [],
      [],
      [],
    ]);
    expect(app.logs).toStrictEqual([
      'verification-code-held profile="profile 1" reason=doNotDisturb',
    ]);
  });

  it("is held by the profile's quiet hours with Show during Do Not Disturb off, and shows once they end", async () => {
    const app = setup();

    app.set("verificationCodesDuringDoNotDisturb", false);
    app.set("quietHours", [{ start: "00:00", end: "00:00" }]);
    await arrive(app, codeEntry("1"));

    expect(app.shown).toStrictEqual([]);

    app.set("quietHours", []);
    await app.notifications.polled("a", feed(codeEntry("2"), codeEntry("1")));
    await settle();

    expect(content(app.shown)).toStrictEqual([
      {
        title: "Sender 2",
        body: `Verification code ${CODE}`,
        actions: ["Copy"],
      },
    ]);
  });

  it("still shows with Show during Do Not Disturb off while notifications are off, and sounds as a code does", async () => {
    const app = setup();

    app.set("verificationCodesDuringDoNotDisturb", false);
    app.set("notifications", false);
    app.set("otherNotificationSound", "sip");
    await arrive(app, entry("2"), codeEntry("1"));

    expect(titles(app.shown)).toStrictEqual(["Sender 1"]);
    expect(app.played).toStrictEqual([{ sound: "sip", volume: 1 }]);
  });

  it("passes important only, which keeps none of the mail beside it", async () => {
    const app = setup({ important: () => Promise.resolve(new Set()) });

    app.set("notificationImportantOnly", true);
    await arrive(app, entry("2"), codeEntry("1"));

    expect(titles(app.shown)).toStrictEqual(["Sender 1"]);
  });

  it("is never told as one of many, nor counted toward that", async () => {
    const app = setup();

    await arrive(app, entry("4"), entry("3"), codeEntry("2"), entry("1"));
    await app.notifications.polled(
      "a",
      feed(entry("9"), entry("8"), entry("7"), entry("6"), codeEntry("5"))
    );

    expect(
      content(app.shown).map(({ title, body }) => [title, body])
    ).toStrictEqual([
      ["Sender 2", `Verification code ${CODE}`],
      ["Sender 1", "Subject 1\nSummary 1"],
      ["Sender 3", "Subject 3\nSummary 3"],
      ["Sender 4", "Subject 4\nSummary 4"],
      ["Sender 5", `Verification code ${CODE}`],
      ["4 new messages", ""],
    ]);
  });

  it("names the profile as a new mail notification does, and leaves the sender out when asked", async () => {
    const app = setup({ state: two });

    app.set("notificationSender", false);
    await app.notifications.polled("b", feed());
    await app.notifications.polled("b", feed(codeEntry("1")));

    expect(content(app.shown)).toStrictEqual([
      {
        title: "New message",
        subtitle: "Work",
        body: `Verification code ${CODE}`,
        actions: ["Copy"],
      },
    ]);
  });

  it("notifies the mail as any other with verification codes off", async () => {
    const app = setup();

    app.set("verificationCodes", false);
    await arrive(app, codeEntry("1"));

    expect(content(app.shown)).toStrictEqual([
      {
        title: "Sender 1",
        body: `Your verification code\nUse ${CODE} to finish signing in`,
        actions: ["Archive", "Mark as Read", "Delete", "Mark as Spam"],
      },
    ]);
    expect(app.logs).toStrictEqual([]);
  });

  it("finds no code on the free version, copying, marking and moving nothing, and holds the mail as any other", async () => {
    const app = setup({ free: true });

    app.set("verificationCodeCopyMode", "immediately");
    app.set("verificationCodeAfterCopy", "trash");
    await arrive(app, codeEntry("1"));

    const shown = content(app.shown);
    const held = setup({ free: true });

    held.set("notifications", false);
    await arrive(held, codeEntry("1"));

    expect([
      shown,
      app.copied,
      app.acted,
      app.logs,
      held.shown,
      held.played,
    ]).toStrictEqual([
      [
        {
          title: "Sender 1",
          body: `Your verification code\nUse ${CODE} to finish signing in`,
          actions: ["Archive", "Mark as Read", "Delete", "Mark as Spam"],
        },
      ],
      [],
      [],
      [],
      [],
      [],
    ]);
  });

  it("logs that a code was found and what was done, never the code or its mail", async () => {
    const app = setup();

    app.set("verificationCodeCopyMode", "immediately");
    app.set("verificationCodeAfterCopy", "trash");
    await arrive(app, codeEntry("1"));

    expect(app.logs).toStrictEqual([
      'verification-code-found profile="profile 1" copy=now',
      'verification-code-copied profile="profile 1" next=delete',
    ]);
  });
});

const silences = (shown: Shown[]) =>
  shown.map((notification) => notification.silent);

describe("sounds", () => {
  it.each([
    ["system", [{ sound: "welcome", volume: 0.5 }]],
    ["duet", [{ sound: "welcome", volume: 0.5 }]],
    ["none", []],
  ] as const)(
    "on the free version, with %s chosen, plays Welcome at its volume or nothing, never the system's sound",
    async (chosen, played) => {
      const app = setup({ free: true });

      app.set("notificationSound", chosen);
      app.set("notificationSoundVolume", 0.5);
      await arrive(app, entry("1"));

      expect([app.played, silences(app.shown)]).toStrictEqual([played, [true]]);
    }
  );

  it("plays new email's sound for new mail and the other notifications' sound for a verification code, one quiet period across both", async () => {
    const app = setup();

    app.set("notificationSound", "duet");
    app.set("otherNotificationSound", "sip");
    await arrive(app, entry("2"), codeEntry("1"));

    expect(app.played).toStrictEqual([{ sound: "sip", volume: 1 }]);
    expect(silences(app.shown)).toStrictEqual([true, true]);

    app.advance(5000);
    await app.notifications.polled("a", feed(entry("3"), entry("2")));
    app.advance(4999);
    await app.notifications.polled(
      "a",
      feed(codeEntry("4"), entry("3"), entry("2"))
    );
    await settle();
    app.advance(1);
    await app.notifications.polled(
      "a",
      feed(codeEntry("5"), codeEntry("4"), entry("3"), entry("2"))
    );
    await settle();

    expect(app.played.map(({ sound }) => sound)).toStrictEqual([
      "sip",
      "duet",
      "sip",
    ]);
  });

  it("plays the chosen sound at the chosen volume once for a poll of several, each notification silent", async () => {
    const app = setup();

    app.set("notificationSound", "knock");
    app.set("notificationSoundVolume", 0.35);
    await arrive(app, entry("3"), entry("2"), entry("1"));

    expect(app.played).toStrictEqual([{ sound: "knock", volume: 0.35 }]);
    expect(silences(app.shown)).toStrictEqual([true, true, true]);
  });

  it("plays one for the notification that tells many at once", async () => {
    const app = setup();

    await arrive(app, entry("5"), entry("4"), entry("3"), entry("2"));

    expect(titles(app.shown)).toStrictEqual(["4 new messages"]);
    expect(app.played).toStrictEqual([{ sound: "welcome", volume: 1 }]);
    expect(silences(app.shown)).toStrictEqual([true]);
  });

  it("plays one for profiles polled together, and again once 5 s have passed since it", async () => {
    const app = setup({ state: two });

    await app.notifications.polled("a", feed());
    await app.notifications.polled("b", feed());
    await app.notifications.polled("a", feed(entry("1")));
    app.advance(4999);
    await app.notifications.polled("b", feed(entry("2")));

    expect(app.shown).toHaveLength(2);
    expect(app.played).toHaveLength(1);

    app.advance(1);
    await app.notifications.polled("a", feed(entry("3"), entry("1")));

    expect(app.played).toHaveLength(2);
  });

  it("reads the sound and its volume as each notification is made", async () => {
    const app = setup();

    await app.notifications.polled("a", feed());
    app.set("notificationSound", "duet");
    app.set("notificationSoundVolume", 0.5);
    await app.notifications.polled("a", feed(entry("1")));

    expect(app.played).toStrictEqual([{ sound: "duet", volume: 0.5 }]);
  });

  it.each(["off", "doNotDisturb", "quietHours", "important"])(
    "asks for no sound while the gate holds the mail: %s",
    async (hold) => {
      const app = setup({
        doNotDisturb: hold === "doNotDisturb" ? { until: null } : undefined,
        important: () => Promise.resolve(new Set()),
      });

      app.set("notifications", hold !== "off");
      app.set(
        "quietHours",
        hold === "quietHours" ? [{ start: "00:00", end: "00:00" }] : []
      );
      app.set("notificationImportantOnly", hold === "important");
      await arrive(app, entry("1"));

      expect([app.shown, app.played]).toStrictEqual([[], []]);
    }
  );

  it("holds nothing by quiet hours or important only on the free version, and never asks the Important feed", async () => {
    const app = setup({
      free: true,
      important: () => Promise.resolve(new Set()),
    });

    app.set("quietHours", [{ start: "00:00", end: "00:00" }]);
    app.set("notificationImportantOnly", true);
    await arrive(app, entry("1"));

    expect([
      app.shown.map((notification) => notification.title),
      app.askedImportant,
    ]).toStrictEqual([["Sender 1"], []]);
  });

  it("sounds for a verification code while the mail beside it is held, in the same quiet period", async () => {
    const app = setup({ doNotDisturb: { until: null } });

    app.set("otherNotificationSound", "glint");
    await arrive(app, entry("2"), codeEntry("1"));

    expect(app.played).toStrictEqual([{ sound: "glint", volume: 1 }]);
    expect(silences(app.shown)).toStrictEqual([true]);

    await app.notifications.polled("a", feed(codeEntry("3"), entry("2")));
    await settle();

    expect(app.shown).toHaveLength(2);
    expect(app.played).toHaveLength(1);
  });

  it("makes no sound with none: Meru plays nothing and every notification is silent", async () => {
    const app = setup();

    app.set("notificationSound", "none");
    app.set("otherNotificationSound", "none");
    await arrive(app, entry("2"), codeEntry("1"));

    expect(app.played).toStrictEqual([]);
    expect(silences(app.shown)).toStrictEqual([true, true]);
  });

  it("lets the system sound only the first notification of a burst with system, and plays nothing of Meru's", async () => {
    const app = setup();

    app.set("notificationSound", "system");
    await arrive(app, entry("2"), entry("1"));
    app.advance(5000);
    await app.notifications.polled(
      "a",
      feed(entry("3"), entry("2"), entry("1"))
    );

    expect(app.played).toStrictEqual([]);
    expect(silences(app.shown)).toStrictEqual([false, true, false]);
  });

  it("plays nothing for a notification the system did not show, which starts no quiet period", async () => {
    const app = setup({ supported: false });

    await arrive(app, entry("1"));

    expect(app.played).toStrictEqual([]);

    app.support();
    await app.notifications.polled("a", feed(entry("2"), entry("1")));

    expect(app.played).toStrictEqual([{ sound: "welcome", volume: 1 }]);
  });

  it("sounds every 5 s under a notification every 4 s, timing the quiet period from the last sound", async () => {
    const app = setup();
    const ids: string[] = [];

    await app.notifications.polled("a", feed());

    for (const id of ["1", "2", "3", "4", "5"]) {
      ids.unshift(id);
      // Each poll after the one before it, as the poller runs them.
      // oxlint-disable-next-line no-await-in-loop
      await app.notifications.polled(
        "a",
        feed(...ids.map((each) => entry(each)))
      );
      app.advance(4000);
    }

    expect(app.shown).toHaveLength(5);
    expect(app.played).toHaveLength(3);
  });

  it("under the background flag shows every notification silent, the system's sound too", async () => {
    const app = setup({ quiet: true });

    app.set("notificationSound", "system");
    await arrive(app, entry("1"));
    app.set("notificationSound", "bloom");
    app.advance(5000);
    await app.notifications.polled("a", feed(entry("2"), entry("1")));

    expect(silences(app.shown)).toStrictEqual([true, true]);
    expect(app.played).toStrictEqual([{ sound: "bloom", volume: 1 }]);
  });

  it("reads notifications, quiet hours and what shows for the profile the mail is in", () => {
    const app = setup({ state: two });

    app.override("b", "notifications", false);
    app.override("a", "notificationSender", false);
    app.notifications.polled("a", feed());
    app.notifications.polled("b", feed());
    app.notifications.polled("a", feed(entry("1")));
    app.notifications.polled("b", feed(entry("2")));

    expect(app.shown.map(({ title }) => title)).toStrictEqual(["New message"]);

    app.set("notifications", false);
    app.override("b", "notifications", true);
    app.notifications.polled("a", feed(entry("3"), entry("1")));
    app.notifications.polled("b", feed(entry("4"), entry("2")));

    expect(app.shown.map(({ title }) => title)).toStrictEqual([
      "New message",
      "Sender 4",
    ]);
  });

  it("holds a profile's mail by its own quiet hours, which replace the app's whole", () => {
    // 14:00 on a Tuesday.
    const app = setup({ state: two });

    app.set("quietHours", [{ start: "13:00", end: "15:00" }]);
    app.override("b", "quietHours", [{ start: "22:00", end: "07:00" }]);
    app.notifications.polled("a", feed());
    app.notifications.polled("b", feed());
    app.notifications.polled("a", feed(entry("1")));
    app.notifications.polled("b", feed(entry("2")));

    expect(app.shown.map(({ title }) => title)).toStrictEqual(["Sender 2"]);
  });

  it("plays the sound the profile the mail is in sets, at the app's volume", () => {
    const app = setup({ state: two });

    app.set("notificationSoundVolume", 0.5);
    app.override("b", "notificationSound", "bloom");
    app.notifications.polled("b", feed());
    app.notifications.polled("b", feed(entry("1")));

    expect(app.played).toStrictEqual([{ sound: "bloom", volume: 0.5 }]);
  });
});

describe("the test notification", () => {
  it("shows the stand-in as the app's settings show mail, with the app's sound, whatever holds notifications", () => {
    const app = setup({
      state: two,
      doNotDisturb: { until: null },
    });

    app.set("notifications", false);
    app.set("notificationSender", false);
    app.set("notificationSound", "duet");
    app.set("notificationSoundVolume", 0.3);
    app.set("quietHours", [
      { start: "00:00", end: "00:00", days: [0, 1, 2, 3, 4, 5, 6] },
    ]);
    app.override("b", "notificationSound", "knock");
    app.notifications.showTest(undefined);

    expect([app.shown, app.played]).toStrictEqual([
      [
        expect.objectContaining({
          title: "New message",
          body: "Your test notification request\nThis is what a new email notification looks like.",
          silent: true,
        }),
      ],
      [{ sound: "duet", volume: 0.3 }],
    ]);
    expect(app.shown[0]).not.toHaveProperty("subtitle");
    expect(app.shown[0]).not.toHaveProperty("actions");
  });

  it("shows it as a profile's settings show mail, named where new mail names its profile, with its sound", () => {
    const app = setup({ state: two });

    app.override("b", "notificationSubject", false);
    app.override("b", "notificationSound", "system");
    app.notifications.showTest("b");

    expect([app.shown, app.played]).toStrictEqual([
      [
        expect.objectContaining({
          title: "Tim from Meru",
          subtitle: "Work",
          body: "This is what a new email notification looks like.",
          silent: false,
        }),
      ],
      [],
    ]);
  });

  it("names no profile with one listed, and puts the name in the text where there is no subtitle", () => {
    const lone = setup();

    lone.notifications.showTest("a");

    const plain = setup({ state: two, hasSubtitle: false });

    plain.notifications.showTest("b");

    expect([
      lone.shown[0]?.title,
      lone.shown[0]?.subtitle,
      plain.shown[0]?.body,
    ]).toStrictEqual([
      "Tim from Meru",
      undefined,
      "Work\nYour test notification request\nThis is what a new email notification looks like.",
    ]);
  });

  it("always sounds and starts no quiet period, so tests 2 s apart both sound and new mail right after one still does", async () => {
    const app = setup();

    app.set("notificationSound", "bloom");
    await app.notifications.polled("a", feed(entry("1")));
    app.notifications.showTest(undefined);
    app.advance(2000);
    app.notifications.showTest("a");
    await app.notifications.polled("a", feed(entry("2"), entry("1")));

    expect([
      app.played.map((request) => request.sound),
      app.shown.map(({ silent }) => silent),
    ]).toStrictEqual([
      ["bloom", "bloom", "bloom"],
      [true, true, true],
    ]);
  });

  it("opens nothing when clicked, and shows nothing for a profile no longer listed", () => {
    const app = setup({ state: two });

    app.notifications.showTest("gone");
    app.notifications.showTest(undefined);
    app.shown[0]?.events.onClick();

    expect([app.shown.length, app.opened]).toStrictEqual([1, []]);
  });
});

describe("the system's sleep", () => {
  it("notifies no new mail and plays nothing while asleep", async () => {
    const app = setup();

    await arrive(app);
    app.suspend();
    await app.notifications.polled("a", feed(entry("2"), entry("1")));

    expect([app.shown, app.played]).toStrictEqual([[], []]);
  });

  it("neither shows nor copies a code while asleep, nor touches its mail", async () => {
    const app = setup();

    app.set("verificationCodeCopyMode", "immediately");
    app.set("verificationCodeAfterCopy", "trash");
    await arrive(app);
    app.suspend();
    await app.notifications.polled("a", feed(codeEntry("2"), entry("1")));
    await settle();

    expect([app.shown, app.copied, app.acted, app.played]).toStrictEqual([
      [],
      [],
      [],
      [],
    ]);
  });

  it("drops a notification that was due as the system went to sleep, after the Important feed's read", async () => {
    const { promise, resolve } =
      Promise.withResolvers<ReadonlySet<string> | null>();
    const app = setup({ important: () => promise });

    app.set("notificationImportantOnly", true);
    await app.notifications.polled("a", feed(entry("1")));

    const told = app.notifications.polled("a", feed(entry("2"), entry("1")));

    app.suspend();
    resolve(new Set(["2"]));
    await told;

    expect([app.shown, app.played]).toStrictEqual([[], []]);
  });

  it("shows no test notification while asleep", () => {
    const app = setup();

    app.suspend();
    app.notifications.showTest("a");

    expect([app.shown, app.played]).toStrictEqual([[], []]);
  });

  it("takes the first feed after a wake as a launch's, notifying none of it, and a later arrival once", async () => {
    const app = setup({ state: two });

    await app.notifications.polled("a", feed(entry("1")));
    await app.notifications.polled("b", feed(entry("5")));
    app.suspend();
    await app.notifications.polled("a", feed(entry("2"), entry("1")));
    app.resume();
    await app.notifications.polled(
      "a",
      feed(entry("3"), entry("2"), entry("1"))
    );
    await app.notifications.polled("b", feed(entry("6"), entry("5")));

    expect(app.shown).toStrictEqual([]);

    await app.notifications.polled(
      "a",
      feed(entry("4"), entry("3"), entry("2"), entry("1"))
    );
    await app.notifications.polled(
      "a",
      feed(entry("4"), entry("3"), entry("2"), entry("1"))
    );

    expect(titles(app.shown)).toStrictEqual(["Sender 4"]);
    expect(app.played).toStrictEqual([{ sound: "welcome", volume: 1 }]);
  });

  it("leaves a wake's first successful feed a launch's when the first read after it fails", async () => {
    const app = setup();

    await app.notifications.polled("a", feed(entry("1")));
    app.suspend();
    app.resume();
    await app.notifications.polled("a", { kind: "failed", reason: "offline" });
    await app.notifications.polled("a", feed(entry("2"), entry("1")));

    expect(app.shown).toStrictEqual([]);

    await app.notifications.polled(
      "a",
      feed(entry("3"), entry("2"), entry("1"))
    );

    expect(titles(app.shown)).toStrictEqual(["Sender 3"]);
  });

  it("takes a resume with no suspend before it as a wake, and notifies as before after it", async () => {
    const app = setup();

    await app.notifications.polled("a", feed(entry("1")));
    app.resume();
    await app.notifications.polled("a", feed(entry("2"), entry("1")));
    await app.notifications.polled(
      "a",
      feed(entry("3"), entry("2"), entry("1"))
    );
    app.notifications.showTest("a");

    expect(titles(app.shown)).toStrictEqual(["Sender 3", "Tim from Meru"]);
  });

  it("takes nothing from a read that began before a wake and ended after it, so the resync's read is the baseline", async () => {
    const app = setup();

    await app.notifications.polled("a", feed(entry("1")));

    const began = app.now();

    app.advance(1000);
    app.suspend();
    app.advance(60_000);
    app.resume();
    await app.notifications.polled("a", feed(entry("1")), undefined, began);
    app.advance(1000);
    await app.notifications.polled("a", feed(entry("2"), entry("1")));

    expect(app.shown).toStrictEqual([]);

    await app.notifications.polled(
      "a",
      feed(entry("3"), entry("2"), entry("1"))
    );

    expect(titles(app.shown)).toStrictEqual(["Sender 3"]);
  });

  it("drops what important only found when a wake came during its read", async () => {
    const { promise, resolve } =
      Promise.withResolvers<ReadonlySet<string> | null>();
    const app = setup({ important: () => promise });

    app.set("notificationImportantOnly", true);
    await app.notifications.polled("a", feed(entry("1")));

    const told = app.notifications.polled("a", feed(entry("2"), entry("1")));

    app.advance(1000);
    app.suspend();
    app.advance(60_000);
    app.resume();
    resolve(new Set(["2"]));
    await told;

    expect([app.shown, app.played]).toStrictEqual([[], []]);
  });
});
