import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FeedOutcome } from "#core/feed.ts";
import { recordInto } from "#core/log.fake.ts";

import {
  FETCH_TIMEOUT,
  MAX_BACKOFF,
  PAGE_SYNC_WAIT,
  POKE_THROTTLE,
  POLL_INTERVAL,
  SIGNED_OUT_INTERVAL,
  createMailPoller,
} from "./mail.ts";

const feed = (unreadCount: number, address?: string): FeedOutcome => ({
  kind: "feed",
  feed: {
    unreadCount,
    ...(address === undefined ? {} : { address }),
    entries: [
      {
        id: "m1",
        link: "https://mail.google.com/mail/u/0?message_id=m1",
        subject: "Hello",
        summary: "",
        senderName: "Ada",
        senderAddress: "ada@example.com",
        contributors: [],
        issued: 0,
      },
    ],
  },
});

const FAILED: FeedOutcome = { kind: "failed", reason: "HTTP 500" };

interface Fetch {
  profileId: string;
  label: string | undefined;
  signal: AbortSignal;
  resolve: (outcome: FeedOutcome) => void;
  reject: (error: Error) => void;
}

/** A feed that answers each fetch only when the test says. */
const setup = () => {
  const fetches: Fetch[] = [];
  const logs: string[] = [];
  const labels = new Map<string, string>();
  let online = true;
  let asleep = false;
  const poller = createMailPoller({
    fetchFeed: (profileId, signal, label) => {
      const { promise, resolve, reject } = Promise.withResolvers<FeedOutcome>();

      fetches.push({ profileId, label, signal, resolve, reject });
      signal.addEventListener("abort", () => {
        reject(signal.reason as Error);
      });

      return promise;
    },
    inboxLabel: (profileId) => labels.get(profileId),
    isOnline: () => online,
    asleep: () => asleep,
    log: recordInto(logs, { profiles: () => [{ id: "a", tabs: [] }] }),
  });
  const changes = vi.fn<() => void>();

  poller.onChange(changes);

  /** Answers the latest fetch of the profile and lets the poller hear it. */
  const answer = async (profileId: string, outcome: FeedOutcome) => {
    const pending = fetches.findLast((made) => made.profileId === profileId);

    pending?.resolve(outcome);
    await vi.advanceTimersByTimeAsync(0);
  };

  const fetchesOf = (profileId: string) =>
    fetches.filter((made) => made.profileId === profileId).length;

  return {
    poller,
    fetches,
    logs,
    labels,
    changes,
    answer,
    fetchesOf,
    goOffline: () => {
      online = false;
    },
    goOnline: () => {
      online = true;
    },
    suspend: () => {
      asleep = true;
    },
    resume: () => {
      asleep = false;
    },
  };
};

describe(createMailPoller, () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("lets a poke poll no sooner than 5 s after the last poll in a release", () => {
    expect(POKE_THROTTLE).toBe(5000);
  });

  it("polls 2 s after a page change in a release", () => {
    expect(PAGE_SYNC_WAIT).toBe(2000);
  });

  it("polls a page change's profile once Gmail has had time to sync, a burst as one", async () => {
    const { poller, answer, fetchesOf } = setup();

    poller.reconcile(["a"], []);
    await answer("a", feed(1));
    await vi.advanceTimersByTimeAsync(POKE_THROTTLE);
    poller.pokeForPage("a");
    await vi.advanceTimersByTimeAsync(PAGE_SYNC_WAIT / 2);
    poller.pokeForPage("a");
    await vi.advanceTimersByTimeAsync(PAGE_SYNC_WAIT / 2 - 1);

    expect(fetchesOf("a")).toBe(1);

    await vi.advanceTimersByTimeAsync(1);

    expect(fetchesOf("a")).toBe(2);
  });

  it("still waits 5 s after the last poll for a page change", async () => {
    const { poller, answer, fetchesOf } = setup();

    poller.reconcile(["a"], []);
    await answer("a", feed(1));
    poller.pokeForPage("a");
    await vi.advanceTimersByTimeAsync(POKE_THROTTLE - 1);

    expect(fetchesOf("a")).toBe(1);

    await vi.advanceTimersByTimeAsync(1);

    expect(fetchesOf("a")).toBe(2);
  });

  it("polls every profile at the start, then 30 s after each poll ends", async () => {
    const { poller, answer, fetchesOf } = setup();

    poller.reconcile(["a", "b"], []);

    expect([fetchesOf("a"), fetchesOf("b")]).toStrictEqual([1, 1]);

    await vi.advanceTimersByTimeAsync(10_000);
    await answer("a", feed(1));
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL - 1);

    expect(fetchesOf("a")).toBe(1);

    await vi.advanceTimersByTimeAsync(1);

    expect(fetchesOf("a")).toBe(2);
    // Still waiting on its first poll, so no second.
    expect(fetchesOf("b")).toBe(1);
  });

  it("knows no count until the first poll ends", () => {
    const { poller } = setup();

    poller.reconcile(["a"], []);

    expect(poller.mail("a")).toStrictEqual({
      status: "unknown",
      unreadCount: null,
    });
  });

  it("holds the count of an answered feed and tells only of a change", async () => {
    const { poller, answer, changes } = setup();

    poller.reconcile(["a"], []);

    await answer("a", feed(3));

    expect(poller.mail("a")).toStrictEqual({ status: "ok", unreadCount: 3 });
    expect(poller.entries("a").map((entry) => entry.id)).toStrictEqual(["m1"]);
    expect(changes).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL);
    await answer("a", feed(3));

    expect(changes).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL);
    await answer("a", feed(4));

    expect(changes).toHaveBeenCalledTimes(2);
  });

  it("reads the label each poll finds for the profile's inbox, and tells it with the poll", async () => {
    const { poller, fetches, labels, answer } = setup();
    const heard: [string, string | undefined][] = [];

    poller.onPoll((profileId, _outcome, _startedAt, label) => {
      heard.push([profileId, label]);
    });
    poller.reconcile(["a"], []);
    await answer("a", feed(3));
    labels.set("a", "^sq_ig_i_personal");
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL);
    await answer("a", feed(1));

    expect(fetches.map(({ label }) => label)).toStrictEqual([
      undefined,
      "^sq_ig_i_personal",
    ]);
    expect(heard).toStrictEqual([
      ["a", undefined],
      ["a", "^sq_ig_i_personal"],
    ]);
    expect(poller.mail("a")).toStrictEqual({ status: "ok", unreadCount: 1 });
  });

  it("reads the whole inbox for a poll whose label's feed is not found, and the label again next", async () => {
    const { poller, fetches, labels, logs, answer } = setup();
    const heard: (string | undefined)[] = [];

    poller.onPoll((_profileId, _outcome, _startedAt, label) => {
      heard.push(label);
    });
    labels.set("a", "^sq_ig_i_personal");
    poller.reconcile(["a"], []);
    await answer("a", { kind: "failed", reason: "HTTP 404" });

    expect(fetches.map(({ label }) => label)).toStrictEqual([
      "^sq_ig_i_personal",
      undefined,
    ]);

    await answer("a", feed(5));

    expect(poller.mail("a")).toStrictEqual({ status: "ok", unreadCount: 5 });
    expect(heard).toStrictEqual([undefined]);
    expect(logs).toContain('mail-label-unfed profile="profile 1"');

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL);

    expect(fetches.at(-1)?.label).toBe("^sq_ig_i_personal");
  });

  it("never falls back for another failure of the label's feed", async () => {
    const { poller, fetches, labels, answer } = setup();

    labels.set("a", "^sq_ig_i_personal");
    poller.reconcile(["a"], []);
    await answer("a", FAILED);

    expect(fetches).toHaveLength(1);
    expect(poller.mail("a").status).toBe("failed");
  });

  it("keeps the count through a failure and clears it once signed out", async () => {
    const { poller, answer } = setup();

    poller.reconcile(["a"], []);
    await answer("a", feed(3));
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL);
    await answer("a", FAILED);

    expect(poller.mail("a")).toStrictEqual({
      status: "failed",
      unreadCount: 3,
    });

    poller.poke("a");
    await vi.advanceTimersByTimeAsync(POKE_THROTTLE);
    await answer("a", { kind: "signedOut" });

    expect(poller.mail("a")).toStrictEqual({
      status: "signedOut",
      unreadCount: null,
    });
    expect(poller.entries("a")).toStrictEqual([]);
  });

  it("holds the account's address a feed gave through a failure, drops it once signed out, and never logs it", async () => {
    const { poller, answer, changes, logs } = setup();
    const seen: (string | undefined)[] = [];

    poller.reconcile(["a"], []);
    seen.push(poller.address("a"));
    await answer("a", feed(3, "me@example.org"));
    seen.push(poller.address("a"));
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL);
    await answer("a", FAILED);
    seen.push(poller.address("a"));

    changes.mockClear();
    poller.poke("a");
    await vi.advanceTimersByTimeAsync(POKE_THROTTLE);
    await answer("a", feed(3, "other@example.org"));
    seen.push(poller.address("a"));

    expect(changes).toHaveBeenCalledOnce();

    poller.poke("a");
    await vi.advanceTimersByTimeAsync(POKE_THROTTLE);
    await answer("a", { kind: "signedOut" });
    seen.push(poller.address("a"));

    expect(seen).toStrictEqual([
      undefined,
      "me@example.org",
      "me@example.org",
      "other@example.org",
      undefined,
    ]);
    expect(logs.join("\n")).not.toMatch(/example\.org/u);
  });

  it("stays signed out through a failure, telling no one, until a poll reads the feed", async () => {
    const { poller, answer, changes } = setup();

    poller.reconcile(["a"], []);
    await answer("a", { kind: "signedOut" });
    changes.mockClear();
    await vi.advanceTimersByTimeAsync(SIGNED_OUT_INTERVAL);
    await answer("a", FAILED);

    expect(poller.mail("a")).toStrictEqual({
      status: "signedOut",
      unreadCount: null,
    });
    expect(changes).not.toHaveBeenCalled();

    poller.poke("a");
    await vi.advanceTimersByTimeAsync(POKE_THROTTLE);
    await answer("a", feed(2));

    expect(poller.mail("a")).toStrictEqual({ status: "ok", unreadCount: 2 });
  });

  it("backs off from failures, 30 s doubling to 5 min, and resets on success", async () => {
    const { poller, answer, fetchesOf } = setup();
    const gaps: number[] = [];

    poller.reconcile(["a"], []);

    for (let index = 0; index < 6; index += 1) {
      const before = fetchesOf("a");
      let waited = 0;

      // oxlint-disable-next-line no-await-in-loop -- each failure in turn
      await answer("a", FAILED);

      while (fetchesOf("a") === before) {
        // oxlint-disable-next-line no-await-in-loop -- the clock moves in turn
        await vi.advanceTimersByTimeAsync(1000);
        waited += 1000;
      }

      gaps.push(waited);
    }

    expect(gaps).toStrictEqual([
      30_000,
      60_000,
      120_000,
      240_000,
      MAX_BACKOFF,
      MAX_BACKOFF,
    ]);

    await answer("a", feed(1));
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL);

    expect(fetchesOf("a")).toBe(8);
  });

  it("counts a fetch that rejects or takes over 15 s as failed", async () => {
    const { poller, fetches, fetchesOf } = setup();

    poller.reconcile(["a"], []);
    fetches[0]?.reject(new Error("net::ERR_CONNECTION_RESET"));
    await vi.advanceTimersByTimeAsync(0);

    expect(poller.mail("a").status).toBe("failed");

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL);

    expect(fetchesOf("a")).toBe(2);

    await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT);

    expect(fetches[1]?.signal.aborted).toBeTruthy();
    expect(poller.mail("a").status).toBe("failed");
  });

  it("polls every 5 min while signed out", async () => {
    const { poller, answer, fetchesOf } = setup();

    poller.reconcile(["a"], []);
    await answer("a", { kind: "signedOut" });
    await vi.advanceTimersByTimeAsync(SIGNED_OUT_INTERVAL - 1);

    expect(fetchesOf("a")).toBe(1);

    await vi.advanceTimersByTimeAsync(1);

    expect(fetchesOf("a")).toBe(2);
  });

  it("polls on a poke no sooner than 5 s after the last poll ended, a burst as one", async () => {
    const { poller, answer, fetchesOf } = setup();

    poller.reconcile(["a"], []);
    await answer("a", feed(1));

    for (let index = 0; index < 5; index += 1) {
      poller.poke("a");
      // oxlint-disable-next-line no-await-in-loop -- the clock moves in turn
      await vi.advanceTimersByTimeAsync(100);
    }

    await vi.advanceTimersByTimeAsync(POKE_THROTTLE - 501);

    expect(fetchesOf("a")).toBe(1);

    await vi.advanceTimersByTimeAsync(1);

    expect(fetchesOf("a")).toBe(2);

    // The poll a poke made counts as the last: the next is 30 s after it.
    await answer("a", feed(1));
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL - 1);

    expect(fetchesOf("a")).toBe(2);
  });

  it("polls at once on a poke long after the last poll", async () => {
    const { poller, answer, fetchesOf } = setup();

    poller.reconcile(["a"], []);
    await answer("a", feed(1));
    await vi.advanceTimersByTimeAsync(POKE_THROTTLE);
    poller.poke("a");
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchesOf("a")).toBe(2);
  });

  it("costs a poll every 5 s at most while the title keeps changing", async () => {
    const { poller, answer, fetchesOf } = setup();

    poller.reconcile(["a"], []);
    await answer("a", feed(1));

    for (let tick = 0; tick < 40; tick += 1) {
      poller.poke("a");
      // oxlint-disable-next-line no-await-in-loop -- the clock moves in turn
      await vi.advanceTimersByTimeAsync(500);
      // oxlint-disable-next-line no-await-in-loop -- each answer in turn
      await answer("a", feed(1));
    }

    // 20 s of pokes: the launch poll and one every 5 s.
    expect(fetchesOf("a")).toBe(5);
  });

  it("never polls a profile twice at once, and polls once more after a poke in flight", async () => {
    const { poller, answer, fetchesOf } = setup();

    poller.reconcile(["a"], []);
    poller.poke("a");
    poller.poke("a");
    await vi.advanceTimersByTimeAsync(POKE_THROTTLE);

    expect(fetchesOf("a")).toBe(1);

    await answer("a", feed(1));
    await vi.advanceTimersByTimeAsync(POKE_THROTTLE);

    expect(fetchesOf("a")).toBe(2);

    await answer("a", feed(2));
    await vi.advanceTimersByTimeAsync(POKE_THROTTLE);

    expect(fetchesOf("a")).toBe(2);
    expect(poller.mail("a").unreadCount).toBe(2);
  });

  it("polls at once on pokeNow inside the 5 s after the last poll", async () => {
    const { poller, answer, fetchesOf } = setup();

    poller.reconcile(["a"], []);
    await answer("a", feed(1));
    poller.pokeNow("a");
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchesOf("a")).toBe(2);
  });

  it("polls as the poll in flight ends on pokeNow during it, not 5 s later", async () => {
    const { poller, answer, fetchesOf } = setup();

    poller.reconcile(["a"], []);
    poller.poke("a");
    poller.pokeNow("a");
    poller.poke("a");
    await answer("a", feed(1));

    expect(fetchesOf("a")).toBe(2);

    await answer("a", feed(1));
    await vi.advanceTimersByTimeAsync(POKE_THROTTLE);

    expect(fetchesOf("a")).toBe(2);
  });

  it("costs a poll now and at most one more for a burst of pokeNow", async () => {
    const { poller, answer, fetchesOf } = setup();

    poller.reconcile(["a"], []);
    await answer("a", feed(1));

    for (let index = 0; index < 5; index += 1) {
      poller.pokeNow("a");
      // oxlint-disable-next-line no-await-in-loop -- the clock moves in turn
      await vi.advanceTimersByTimeAsync(10);
    }

    expect(fetchesOf("a")).toBe(2);

    await answer("a", feed(1));

    expect(fetchesOf("a")).toBe(3);

    await answer("a", feed(1));
    await vi.advanceTimersByTimeAsync(POKE_THROTTLE);

    expect(fetchesOf("a")).toBe(3);
  });

  it("pokes every profile at once", async () => {
    const { poller, answer, fetchesOf } = setup();

    poller.reconcile(["a", "b"], []);
    await answer("a", feed(1));
    await answer("b", feed(1));
    poller.pokeAll();
    await vi.advanceTimersByTimeAsync(POKE_THROTTLE);

    expect([fetchesOf("a"), fetchesOf("b")]).toStrictEqual([2, 2]);
  });

  it("skips a poll due while offline and polls on the next timer once back, with no poke", async () => {
    const { poller, answer, fetchesOf, goOffline, goOnline } = setup();

    poller.reconcile(["a"], []);
    await answer("a", feed(1));
    goOffline();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL);
    poller.poke("a");
    await vi.advanceTimersByTimeAsync(POKE_THROTTLE);

    expect(fetchesOf("a")).toBe(1);

    goOnline();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL);

    expect(fetchesOf("a")).toBe(2);
  });

  it("tells a first poll skipped while offline as failed, and polls once back", async () => {
    const { poller, answer, fetchesOf, changes, goOffline, goOnline } = setup();

    goOffline();
    poller.reconcile(["a"], []);
    await vi.advanceTimersByTimeAsync(0);

    expect([fetchesOf("a"), poller.mail("a").status]).toStrictEqual([
      0,
      "failed",
    ]);
    expect(changes).toHaveBeenCalledOnce();

    goOnline();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL);
    await answer("a", feed(2));

    expect(poller.mail("a")).toStrictEqual({ status: "ok", unreadCount: 2 });
  });

  it("polls at once when poked as the network returns", async () => {
    const { poller, answer, fetchesOf, goOffline, goOnline } = setup();

    poller.reconcile(["a"], []);
    await answer("a", feed(1));
    goOffline();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL);
    goOnline();
    poller.pokeAll();
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchesOf("a")).toBe(2);
  });

  it("starts no poll while the system sleeps, by its timer, a retry's, any poke or a profile added, and reads no label", async () => {
    const { poller, answer, fetches, fetchesOf, suspend } = setup();

    poller.reconcile(["a", "b"], []);
    await answer("a", feed(1));
    await answer("b", FAILED);
    suspend();
    poller.poke("a");
    poller.pokeNow("a");
    poller.pokeForPage("a");
    poller.pokeAll();
    poller.reconcile(["a", "b", "c"], []);
    await vi.advanceTimersByTimeAsync(MAX_BACKOFF * 2);

    const label = await poller.readLabel("a", "^iim");

    expect([fetches.length, fetchesOf("c"), label]).toStrictEqual([
      2,
      0,
      { kind: "failed", reason: "asleep" },
    ]);
    expect(poller.mail("a")).toStrictEqual({ status: "ok", unreadCount: 1 });
  });

  it("polls again once awake, on a poke or its timer", async () => {
    const { poller, answer, fetchesOf, suspend, resume } = setup();

    poller.reconcile(["a", "b"], []);
    await answer("a", feed(1));
    await answer("b", feed(1));
    suspend();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL * 3);
    resume();
    poller.pokeNow("a");
    await vi.advanceTimersByTimeAsync(0);

    expect([fetchesOf("a"), fetchesOf("b")]).toStrictEqual([2, 1]);

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL);

    expect(fetchesOf("b")).toBe(2);
  });

  it("lets a poll in flight at suspend end and tell its outcome, and starts none after it though poked during it", async () => {
    const { poller, answer, fetchesOf, suspend } = setup();
    const told: FeedOutcome[] = [];

    poller.onPoll((_profileId, outcome) => {
      told.push(outcome);
    });
    poller.reconcile(["a"], []);
    suspend();
    poller.pokeNow("a");
    await answer("a", feed(3));
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL);

    expect([fetchesOf("a"), told, poller.mail("a")]).toStrictEqual([
      1,
      [feed(3)],
      { status: "ok", unreadCount: 3 },
    ]);
  });

  it("stops a removed profile's polling, aborts its poll and drops its result", async () => {
    const { poller, fetches, fetchesOf, changes } = setup();

    poller.reconcile(["a"], []);
    poller.reconcile([], []);

    expect(fetches[0]?.signal.aborted).toBeTruthy();

    fetches[0]?.resolve(feed(9));
    poller.poke("a");
    await vi.advanceTimersByTimeAsync(SIGNED_OUT_INTERVAL * 2);

    expect(fetchesOf("a")).toBe(1);
    expect(poller.mail("a")).toStrictEqual({
      status: "unknown",
      unreadCount: null,
    });
    expect(changes).toHaveBeenCalledOnce();
  });

  it("stops polling a profile whose mail is not checked, clearing what it read at once, and polls it at once when checked again", async () => {
    const { poller, answer, fetchesOf, changes } = setup();

    poller.reconcile(["a", "b"], []);
    await answer("a", feed(4, "me@example.org"));
    await answer("b", feed(1));
    changes.mockClear();
    poller.reconcile(["a", "b"], ["a"]);

    const off = [
      poller.mail("a"),
      poller.entries("a"),
      poller.address("a"),
      changes.mock.calls.length,
    ];

    poller.pokeAll();
    await vi.advanceTimersByTimeAsync(SIGNED_OUT_INTERVAL * 2);

    const fetchedWhileOff = fetchesOf("a");

    poller.reconcile(["a", "b"], []);

    expect([
      off,
      fetchedWhileOff,
      fetchesOf("a"),
      poller.mail("a").status,
    ]).toStrictEqual([
      [{ status: "notChecked", unreadCount: null }, [], undefined, 1],
      1,
      2,
      "unknown",
    ]);
  });

  it("drops what a poll in flight reads once the profile's mail is not checked, however often it was switched", async () => {
    const { poller, fetches } = setup();

    poller.reconcile(["a"], []);
    poller.reconcile(["a"], ["a"]);
    poller.reconcile(["a"], []);
    poller.reconcile(["a"], ["a"]);

    for (const pending of fetches) {
      pending.resolve(feed(3, "me@example.org"));
    }

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL);

    expect([
      fetches.length,
      fetches.every((made) => made.signal.aborted),
      poller.mail("a"),
      poller.address("a"),
      poller.entries("a"),
    ]).toStrictEqual([
      2,
      true,
      { status: "notChecked", unreadCount: null },
      undefined,
      [],
    ]);
  });

  it("tells each poll's outcome as it ends, failures included, but none of a removed profile", async () => {
    const { poller, answer } = setup();
    const polls: [string, FeedOutcome][] = [];

    poller.onPoll((profileId, outcome) => polls.push([profileId, outcome]));
    poller.reconcile(["a", "b"], []);
    await answer("a", feed(1));
    await answer("b", FAILED);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL);
    poller.reconcile(["b"], []);
    await answer("a", feed(2));

    expect(polls).toStrictEqual([
      ["a", feed(1)],
      ["b", FAILED],
    ]);
  });

  it("tells when each poll's request started, not when it ended", async () => {
    const { poller, answer } = setup();
    const started: number[] = [];
    const before = Date.now();

    poller.onPoll((_profileId, _outcome, startedAt) => started.push(startedAt));
    poller.reconcile(["a"], []);
    await vi.advanceTimersByTimeAsync(1000);
    await answer("a", feed(1));

    expect(started).toStrictEqual([before]);
  });

  it("logs the status and count, never what a message says", async () => {
    const { poller, answer, logs } = setup();

    poller.reconcile(["a"], []);
    await answer("a", feed(2));

    expect(logs).toStrictEqual([
      'mail-status-changed profile="profile 1" status=ok unread=2',
    ]);
    expect(logs.join("\n")).not.toMatch(/Hello|Ada|example\.com/u);
  });
});
