import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FeedEntry, FeedOutcome, MailStatus } from "#core/feed.ts";
import { WAIT_LIMIT } from "#core/inbox.ts";
import { recordInto } from "#core/log.fake.ts";
import type { ActionOutcome, MailAction } from "#core/mail-actions.ts";
import { createInitialSettings } from "#core/settings.ts";
import { gmailTab, newProfile } from "#core/state.ts";
import type { State } from "#core/state.ts";

import { createInbox } from "./inbox.ts";
import { PAGE_SYNC_WAIT } from "./mail.ts";
import { createSettingsStore } from "./settings.ts";

const GMAIL = "https://mail.google.com/mail/u/0/";

const entry = (id: string, issued: number): FeedEntry => ({
  id,
  link: `https://mail.google.com/mail/u/0/?view=cv&message_id=${id}`,
  subject: `Subject ${id}`,
  summary: "",
  senderName: `Sender ${id}`,
  senderAddress: `${id}@example.com`,
  contributors: [],
  issued,
});

const sender = (address: string) => ({ name: address, address });

const two: State = {
  version: 1,
  profiles: [
    {
      ...newProfile("a", "Default"),
      tabs: [gmailTab(), { id: "c1", app: "calendar", url: "", title: "" }],
    },
    newProfile("b", "Work"),
  ],
  selectedProfileId: "a",
};

const feedOf = (entries: FeedEntry[]): FeedOutcome => ({
  kind: "feed",
  feed: { unreadCount: entries.length, entries },
});

const setup = (
  initial: State = two,
  allowed = () => true,
  senderIcons?: (domains: readonly string[]) => Record<string, string> | null
) => {
  const feeds: Record<string, { status: MailStatus; entries: FeedEntry[] }> = {
    a: { status: "ok", entries: [entry("a1", 30), entry("a2", 10)] },
    b: { status: "ok", entries: [entry("b1", 20)] },
  };
  const runs: {
    profileId: string;
    action: MailAction;
    messageId: string;
    settle: (outcome: ActionOutcome) => void;
  }[] = [];
  const opened: [string, string][] = [];
  const poked: string[] = [];
  const logs: string[] = [];
  const overlay = { open: false, opens: 0, closes: 0 };
  let changes = 0;
  const settings = createSettingsStore({
    initial: createInitialSettings(),
    save: () => Promise.resolve(),
    platform: "darwin",
    log: recordInto(logs),
  });

  const inbox = createInbox({
    mail: {
      mail: (profileId) => ({
        status: feeds[profileId]?.status ?? "unknown",
        unreadCount: feeds[profileId]?.entries.length ?? null,
      }),
      entries: (profileId) => feeds[profileId]?.entries ?? [],
      pokeNow: (profileId) => {
        poked.push(profileId);
      },
    },
    run: (profileId, action, messageId) => {
      const { promise, resolve } = Promise.withResolvers<ActionOutcome>();

      runs.push({ profileId, action, messageId, settle: resolve });

      return promise;
    },
    open: (profileId, url) => {
      opened.push([profileId, url]);

      return Promise.resolve();
    },
    inbox: GMAIL,
    includes: (profileId) => settings.get("unifiedInbox", profileId),
    initial,
    overlay: {
      isOpen: () => overlay.open,
      open: () => {
        overlay.open = true;
        overlay.opens += 1;
      },
      close: () => {
        overlay.open = false;
        overlay.closes += 1;
      },
    },
    allowed,
    ...(senderIcons && { senderIcons }),
    log: recordInto(logs),
  });

  inbox.onChange(() => {
    changes += 1;
  });
  settings.onChange("unifiedInbox", inbox.refresh);

  const rows = () =>
    inbox.shellSlice().rows.map((row) => `${row.profileId}/${row.messageId}`);

  return {
    inbox,
    settings,
    feeds,
    runs,
    opened,
    poked,
    logs,
    rows,
    overlay,
    changes: () => changes,
    /** Each row with the action it waits on, if any. */
    waiting: () =>
      inbox
        .shellSlice()
        .rows.map((row) => [`${row.profileId}/${row.messageId}`, row.waiting]),
    /** A poll of the profile that started at `startedAt` read `entries`. */
    poll: (profileId: string, entries: FeedEntry[], startedAt: number) => {
      const feed = feeds[profileId];

      if (feed) {
        feed.entries = entries;
      }

      inbox.polled(profileId, feedOf(entries), startedAt);
    },
    /** A poll of the profile that started at `startedAt` found it signed out, or failed. */
    pollEnded: (
      profileId: string,
      kind: "signedOut" | "failed",
      startedAt: number
    ) => {
      if (kind === "signedOut") {
        feeds[profileId] = { status: "signedOut", entries: [] };
      }

      inbox.polled(
        profileId,
        kind === "failed" ? { kind, reason: "HTTP 500" } : { kind },
        startedAt
      );
    },
  };
};

const OK: ActionOutcome = { kind: "ok" };

/** Runs the action to its request's end with `outcome`, and gives that moment. */
const act = async (
  app: ReturnType<typeof setup>,
  [profileId, messageId, action]: [string, string, MailAction],
  outcome: ActionOutcome = OK
) => {
  const running = app.inbox.runAction(profileId, messageId, action);

  app.runs.at(-1)?.settle(outcome);
  await running;

  return Date.now();
};

describe(createInbox, () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1000 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends nothing of any mail while closed, and every profile's mail newest first while open", () => {
    const app = setup();

    expect(app.inbox.shellSlice()).toStrictEqual({
      open: false,
      profiles: [],
      rows: [],
      senderIcons: null,
      notice: null,
    });

    app.inbox.setOpen(true);

    expect(app.rows()).toStrictEqual(["a/a1", "b/b1", "a/a2"]);
    expect(app.inbox.shellSlice().senderIcons).toBeNull();
    expect(app.inbox.shellSlice().profiles).toStrictEqual([
      {
        id: "a",
        name: "Default",
        status: "ok",
        unreadCount: 2,
        listed: 2,
      },
      { id: "b", name: "Work", status: "ok", unreadCount: 1, listed: 1 },
    ]);
  });

  it("asks for the icons of its rows' sender domains once each while open, sends what it is given, and asks for none while closed", () => {
    const asked: string[][] = [];
    const icon = "data:image/png;base64,AAAA";
    const app = setup(
      two,
      () => true,
      (domains) => {
        asked.push([...domains]);

        return { "a.example": icon };
      }
    );

    app.inbox.shellSlice();
    app.feeds.a = {
      status: "ok",
      entries: [
        { ...entry("a1", 30), senderAddress: "ada@A.Example" },
        { ...entry("a2", 10), senderAddress: "not an address" },
      ],
    };
    app.feeds.b = {
      status: "ok",
      entries: [{ ...entry("b1", 20), senderAddress: "bea@a.example" }],
    };
    app.inbox.setOpen(true);

    expect(app.inbox.shellSlice().senderIcons).toStrictEqual({
      "a.example": icon,
    });
    expect(asked).toStrictEqual([["a.example"]]);
  });

  it("asks for the icons of a row's first two contributors' domains, not a third's", () => {
    const asked: string[][] = [];
    const app = setup(
      two,
      () => true,
      (domains) => {
        asked.push([...domains]);

        return {};
      }
    );

    app.feeds.a = {
      status: "ok",
      entries: [
        {
          ...entry("a1", 30),
          senderAddress: "ada@a.example",
          contributors: [
            sender("ben@b.example"),
            sender("cy@c.example"),
            sender("dee@d.example"),
          ],
        },
      ],
    };
    app.feeds.b = { status: "ok", entries: [] };
    app.inbox.setOpen(true);
    app.inbox.shellSlice();

    expect(asked).toStrictEqual([["a.example", "b.example", "c.example"]]);
  });

  it("sends a row's ten contributors whole", () => {
    const contributors = Array.from({ length: 10 }, (_, index) =>
      sender(`c${index}@example.com`)
    );
    const app = setup();

    app.feeds.a = {
      status: "ok",
      entries: [{ ...entry("a1", 30), contributors }],
    };
    app.inbox.setOpen(true);

    expect(app.inbox.shellSlice().rows[0]?.contributors).toStrictEqual(
      contributors
    );
  });

  it("leaves out the mail of a profile whose own setting keeps it from the inbox, and shows it again once that goes", async () => {
    const app = setup();

    app.inbox.setOpen(true);
    await app.settings.setOverride("b", "unifiedInbox", false);

    expect([
      app.rows(),
      app.inbox.shellSlice().profiles.map((profile) => profile.id),
      app.changes(),
    ]).toStrictEqual([["a/a1", "a/a2"], ["a"], 1]);

    await app.inbox.openMessage("b", "b1");

    expect(app.opened).toStrictEqual([]);

    await app.settings.clearOverride("b", "unifiedInbox");

    expect(app.rows()).toStrictEqual(["a/a1", "b/b1", "a/a2"]);
    expect(app.changes()).toBe(2);
  });

  it("opens its overlay once and closes it once, however often asked", () => {
    const app = setup();

    app.inbox.setOpen(true);
    app.inbox.setOpen(true);
    app.inbox.setOpen(false);
    app.inbox.setOpen(false);

    expect([app.overlay.opens, app.overlay.closes]).toStrictEqual([1, 1]);
  });

  it("does not open with one profile, and closes when one is left", () => {
    const one = setup({ ...two, profiles: [newProfile("a", "Default")] });

    one.inbox.setOpen(true);

    expect(one.inbox.isOpen()).toBeFalsy();

    const app = setup();

    app.inbox.setOpen(true);
    app.inbox.follow({ ...two, profiles: [newProfile("a", "Default")] });

    expect(app.inbox.isOpen()).toBeFalsy();
  });

  it("opens without Meru Pro neither the overlay nor anything of any mail, and opens once it is granted", async () => {
    let granted = false;
    const app = setup(two, () => granted);

    app.inbox.setOpen(true);
    await app.inbox.openMessage("a", "a1");
    await app.inbox.runAction("a", "a1", "markAsRead");

    const free = [
      app.inbox.isOpen(),
      app.overlay.opens,
      app.inbox.shellSlice().rows,
      app.opened,
      app.runs.length,
      app.changes(),
    ];

    granted = true;
    app.inbox.setOpen(true);

    expect([free, app.inbox.isOpen()]).toStrictEqual([
      [false, 0, [], [], 0, 0],
      true,
    ]);
  });

  it("stays open when another profile or tab is selected, which closes it through the request that selected", () => {
    const app = setup();

    app.inbox.setOpen(true);
    app.inbox.follow({ ...two, doNotDisturb: { until: null } });
    app.inbox.follow({ ...two, selectedProfileId: "b" });

    expect(app.inbox.isOpen()).toBeTruthy();
  });

  it("opens a listed message at its link in its profile, leaving the close to what shows it", async () => {
    const app = setup();

    app.inbox.setOpen(true);
    await app.inbox.openMessage("b", "b1");

    expect(app.opened).toStrictEqual([
      ["b", "https://mail.google.com/mail/u/0/?view=cv&message_id=b1"],
    ]);
  });

  it("opens Gmail's inbox for a link that is not Gmail's", async () => {
    const app = setup();

    app.feeds.a = {
      status: "ok",
      entries: [
        { ...entry("a9", 1), link: "https://example.com/?message_id=a9" },
      ],
    };
    app.inbox.setOpen(true);
    await app.inbox.openMessage("a", "a9");

    expect(app.opened).toStrictEqual([["a", GMAIL]]);
  });

  it("refuses to open or act on what it does not list: another profile's id, an unknown profile, a closed inbox, a feed that does not read", async () => {
    const app = setup();

    await app.inbox.openMessage("a", "a1");
    await app.inbox.runAction("a", "a1", "archive");
    app.inbox.setOpen(true);
    await app.inbox.openMessage("a", "b1");
    await app.inbox.openMessage("z", "a1");
    await app.inbox.runAction("b", "a1", "archive");
    app.feeds.b = { status: "signedOut", entries: [entry("b1", 20)] };
    await app.inbox.runAction("b", "b1", "delete");
    app.feeds.b = { status: "failed", entries: [entry("b1", 20)] };
    await app.inbox.runAction("b", "b1", "delete");

    expect(app.opened).toStrictEqual([]);
    expect(app.runs).toStrictEqual([]);
    expect(app.logs).toHaveLength(7);
    expect(app.logs.join("\n")).not.toMatch(/Subject|Sender|example/u);
  });

  it("shows no rows of a profile whose feed does not read", () => {
    const app = setup();

    app.feeds.b = { status: "failed", entries: [entry("b1", 20)] };
    app.inbox.setOpen(true);

    expect(app.rows()).toStrictEqual(["a/a1", "a/a2"]);
    expect(app.inbox.shellSlice().profiles[1]).toMatchObject({
      status: "failed",
      listed: 0,
    });
  });

  it("keeps an action's row in the list as waiting while its request runs and after, runs it for its profile, and runs nothing more for it", async () => {
    const app = setup();

    app.inbox.setOpen(true);
    await Promise.all([
      app.inbox.runAction("b", "b1", "archive"),
      (async () => {
        expect(app.waiting()).toStrictEqual([
          ["a/a1", null],
          ["b/b1", "archive"],
          ["a/a2", null],
        ]);
        expect(
          app.runs.map(({ profileId, action, messageId }) => [
            profileId,
            action,
            messageId,
          ])
        ).toStrictEqual([["b", "archive", "b1"]]);
        // A second press, of any action, sends nothing more.
        await app.inbox.runAction("b", "b1", "delete");
        expect(app.runs).toHaveLength(1);
        app.runs[0]?.settle({ kind: "ok" });
      })(),
    ]);

    expect(app.waiting()[1]).toStrictEqual(["b/b1", "archive"]);
    expect(app.logs.at(-1)).toMatch(/^inbox-message-refused .*not-offered/u);
  });

  it("removes a row once a poll started in or after the millisecond its request ended no longer lists it, with no notice, and lets an earlier poll decide nothing", async () => {
    const app = setup();

    app.inbox.setOpen(true);

    const endedAt = await act(app, ["b", "b1", "archive"]);

    // A poll in flight as it ran, which read the feed before the action.
    app.poll("b", [entry("b1", 20)], endedAt - 1);
    vi.advanceTimersByTime(PAGE_SYNC_WAIT);

    expect([app.waiting()[1], app.poked]).toStrictEqual([
      ["b/b1", "archive"],
      [],
    ]);

    app.poll("b", [], endedAt);

    expect([app.rows(), app.inbox.shellSlice().notice]).toStrictEqual([
      ["a/a1", "a/a2"],
      null,
    ]);
  });

  it("asks for a recheck 2 s after a read that still lists the message, and puts the row back with the notice when that read lists it too", async () => {
    const app = setup();

    app.inbox.setOpen(true);

    const endedAt = await act(app, ["a", "a1", "markAsRead"]);
    const both = [entry("a1", 30), entry("a2", 10)];

    app.poll("a", both, endedAt);
    vi.advanceTimersByTime(PAGE_SYNC_WAIT - 1);

    expect(app.poked).toStrictEqual([]);

    vi.advanceTimersByTime(1);

    expect(app.poked).toStrictEqual(["a"]);

    // Another poll before the recheck's time decides nothing.
    app.poll("a", both, Date.now() - 1);

    expect(app.waiting()[0]).toStrictEqual(["a/a1", "markAsRead"]);

    app.poll("a", both, Date.now());

    expect([app.waiting(), app.inbox.shellSlice().notice]).toStrictEqual([
      [
        ["a/a1", null],
        ["b/b1", null],
        ["a/a2", null],
      ],
      { action: "markAsRead", profileId: "a", reason: "failed", id: 1 },
    ]);
    expect(app.logs.at(-1)).toMatch(
      /^inbox-action-refused .*action=markAsRead/u
    );
  });

  it("removes a row whose recheck no longer lists it", async () => {
    const app = setup();

    app.inbox.setOpen(true);

    const endedAt = await act(app, ["a", "a1", "delete"]);

    app.poll("a", [entry("a1", 30), entry("a2", 10)], endedAt);
    vi.advanceTimersByTime(PAGE_SYNC_WAIT);
    app.poll("a", [entry("a2", 10)], Date.now());

    expect([app.rows(), app.inbox.shellSlice().notice]).toStrictEqual([
      ["b/b1", "a/a2"],
      null,
    ]);
  });

  it("puts a failed action's row back and says why, until the next action or a close", async () => {
    const app = setup();

    app.inbox.setOpen(true);
    await act(app, ["a", "a1", "delete"], {
      kind: "failed",
      reason: "timed out",
    });

    expect([app.waiting(), app.inbox.shellSlice().notice]).toStrictEqual([
      [
        ["a/a1", null],
        ["b/b1", null],
        ["a/a2", null],
      ],
      { action: "delete", profileId: "a", reason: "failed", id: 1 },
    ]);

    const signedOut = app.inbox.runAction("b", "b1", "markAsSpam");

    expect(app.inbox.shellSlice().notice).toBeNull();
    app.runs[1]?.settle({ kind: "signedOut" });
    await signedOut;

    expect(app.inbox.shellSlice().notice).toStrictEqual({
      action: "markAsSpam",
      profileId: "b",
      reason: "signedOut",
      id: 2,
    });

    app.inbox.setOpen(false);
    app.inbox.setOpen(true);

    expect(app.inbox.shellSlice().notice).toBeNull();
  });

  it("gives up 30 s after the request with only failed polls, putting the row back with no notice, and lets a later poll remove it", async () => {
    const app = setup();

    app.inbox.setOpen(true);

    const endedAt = await act(app, ["b", "b1", "archive"]);

    app.pollEnded("b", "failed", endedAt);
    vi.advanceTimersByTime(WAIT_LIMIT - 1);

    expect(app.waiting()[1]).toStrictEqual(["b/b1", "archive"]);

    const before = app.changes();

    vi.advanceTimersByTime(1);

    expect([
      app.waiting()[1],
      app.inbox.shellSlice().notice,
      app.changes() - before,
    ]).toStrictEqual([["b/b1", null], null, 1]);
    expect(app.logs.at(-1)).toMatch(
      /^inbox-action-unconfirmed .*action=archive/u
    );

    app.poll("b", [], Date.now());

    expect(app.rows()).toStrictEqual(["a/a1", "a/a2"]);
  });

  it("gives up 30 s after the request with the notice when a read still listed it and its recheck failed, as Gmail most likely refused it", async () => {
    const app = setup();

    app.inbox.setOpen(true);

    const endedAt = await act(app, ["b", "b1", "delete"]);

    app.poll("b", [entry("b1", 20)], endedAt);
    vi.advanceTimersByTime(PAGE_SYNC_WAIT);
    app.pollEnded("b", "failed", Date.now());
    vi.advanceTimersByTime(endedAt + WAIT_LIMIT - 1 - Date.now());

    expect(app.waiting()[1]).toStrictEqual(["b/b1", "delete"]);

    vi.advanceTimersByTime(1);

    expect([app.waiting()[1], app.inbox.shellSlice().notice]).toStrictEqual([
      ["b/b1", null],
      { action: "delete", profileId: "b", reason: "failed", id: 1 },
    ]);
    expect(app.logs.at(-1)).toMatch(/^inbox-action-refused .*action=delete/u);
  });

  it("tells a second failure of the same action as a notice of its own, which replaces the first", async () => {
    const app = setup();

    app.inbox.setOpen(true);

    const first = app.inbox.runAction("a", "a1", "delete");
    const second = app.inbox.runAction("a", "a2", "delete");

    app.runs[0]?.settle({ kind: "failed", reason: "timed out" });
    await first;

    const told = app.inbox.shellSlice().notice;

    app.runs[1]?.settle({ kind: "failed", reason: "timed out" });
    await second;

    expect([told, app.inbox.shellSlice().notice]).toStrictEqual([
      { action: "delete", profileId: "a", reason: "failed", id: 1 },
      { action: "delete", profileId: "a", reason: "failed", id: 2 },
    ]);
  });

  it("shows a row still waiting as waiting when closed and opened again", async () => {
    const app = setup();

    app.inbox.setOpen(true);
    await act(app, ["a", "a2", "archive"]);
    app.inbox.setOpen(false);
    app.inbox.setOpen(true);

    expect(app.waiting()[2]).toStrictEqual(["a/a2", "archive"]);
  });

  it("tells nothing on the next open of a failure or a refusal that landed while it was closed", async () => {
    const app = setup();

    app.inbox.setOpen(true);

    const failing = app.inbox.runAction("a", "a1", "archive");
    const endedAt = await act(app, ["b", "b1", "markAsRead"]);

    app.inbox.setOpen(false);
    app.runs[0]?.settle({ kind: "failed", reason: "timed out" });
    await failing;
    app.poll("b", [entry("b1", 20)], endedAt);
    vi.advanceTimersByTime(PAGE_SYNC_WAIT);
    app.poll("b", [entry("b1", 20)], Date.now());
    app.inbox.setOpen(true);

    expect([app.waiting(), app.inbox.shellSlice().notice]).toStrictEqual([
      [
        ["a/a1", null],
        ["b/b1", null],
        ["a/a2", null],
      ],
      null,
    ]);
  });

  it("forgets a removed profile's waits, and ignores what they come to", async () => {
    const app = setup();

    app.inbox.setOpen(true);

    const running = app.inbox.runAction("b", "b1", "archive");

    app.inbox.follow({
      ...two,
      profiles: [...two.profiles, newProfile("c", "Third")].filter(
        (profile) => profile.id !== "b"
      ),
    });
    app.runs[0]?.settle({ kind: "failed", reason: "profile removed" });
    await running;

    expect(app.inbox.shellSlice().notice).toBeNull();
    expect(app.rows()).toStrictEqual(["a/a1", "a/a2"]);
  });

  it("ends a profile's waits with no notice at a poll that finds it signed out, its running ones too", async () => {
    const app = setup();

    app.inbox.setOpen(true);

    const endedAt = await act(app, ["a", "a1", "archive"]);
    const running = app.inbox.runAction("a", "a2", "delete");

    app.pollEnded("a", "signedOut", endedAt - 1);

    expect(app.rows()).toStrictEqual(["b/b1"]);

    app.runs[1]?.settle({ kind: "ok" });
    await running;
    // Signed in again, its feed lists both.
    app.feeds.a = { status: "ok", entries: [entry("a1", 30), entry("a2", 10)] };

    expect([app.waiting(), app.inbox.shellSlice().notice]).toStrictEqual([
      [
        ["a/a1", null],
        ["b/b1", null],
        ["a/a2", null],
      ],
      null,
    ]);
  });

  it("tells of each poll while open, so a changed list reaches the shell", () => {
    const app = setup();

    app.poll("a", [entry("a3", 40)], 0);

    expect(app.changes()).toBe(0);

    app.inbox.setOpen(true);
    app.poll("a", [entry("a3", 40)], 0);

    expect(app.changes()).toBe(1);
    expect(app.rows()).toStrictEqual(["a/a3", "b/b1"]);
  });
});
