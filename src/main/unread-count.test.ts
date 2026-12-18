import { describe, expect, it } from "vitest";

import type { UnreadCountSection } from "#core/settings.ts";

import type { Mail } from "./mail.ts";
import { createSenderRegistry } from "./senders.ts";
import { createUnreadCounts } from "./unread-count.ts";

const GMAIL_A = 11;
const GMAIL_B = 12;

/** A poller whose feeds read what a test sets, and a preference per profile. */
const setup = () => {
  const feeds = new Map<string, Mail>([
    ["a", { status: "ok", unreadCount: 2 }],
    ["b", { status: "ok", unreadCount: 5 }],
  ]);
  const mailListeners = new Set<() => void>();
  let appSection: UnreadCountSection = "inbox";
  let badges = true;
  const ownSections = new Map<string, UnreadCountSection>();
  const sectionListeners = new Set<() => void>();
  const senders = createSenderRegistry();
  const drops = new Map([
    [
      GMAIL_A,
      senders.register(GMAIL_A, {
        role: "content-view",
        profileId: "a",
        tabId: "gmail",
      }),
    ],
    [
      GMAIL_B,
      senders.register(GMAIL_B, {
        role: "content-view",
        profileId: "b",
        tabId: "gmail",
      }),
    ],
  ]);
  const counts = createUnreadCounts({
    mail: {
      mail: (profileId) =>
        feeds.get(profileId) ?? { status: "unknown", unreadCount: null },
      onChange: (listener) => {
        mailListeners.add(listener);
      },
    },
    badges: () => badges,
    section: (profileId) => ownSections.get(profileId) ?? appSection,
    onPreferencesChange: (listener) => {
      sectionListeners.add(listener);
    },
    profileIds: () => ["a", "b"],
    senders,
  });
  let told = 0;

  counts.onChange(() => {
    told += 1;
  });

  const tellSection = () => {
    for (const listener of sectionListeners) {
      listener();
    }
  };

  return {
    counts,
    shown: () => [counts.mail("a").unreadCount, counts.mail("b").unreadCount],
    told: () => told,
    report: (profileId: "a" | "b", text: string) => {
      counts.report(
        profileId === "a" ? GMAIL_A : GMAIL_B,
        {
          profileId,
          tabId: "gmail",
        },
        text
      );
    },
    poll: (profileId: string, mail: Mail) => {
      feeds.set(profileId, mail);

      for (const listener of mailListeners) {
        listener();
      }
    },
    setBadges: (on: boolean) => {
      badges = on;
      tellSection();
    },
    setApp: (section: UnreadCountSection) => {
      appSection = section;
      tellSection();
    },
    setOwn: (profileId: string, section: UnreadCountSection | undefined) => {
      if (section === undefined) {
        ownSections.delete(profileId);
      } else {
        ownSections.set(profileId, section);
      }

      tellSection();
    },
    drop: (webContentsId: number) => drops.get(webContentsId)?.(),
  };
};

describe(createUnreadCounts, () => {
  it("shows the feed's count under Inbox only, whatever the page shows", () => {
    const run = setup();

    run.report("a", "1 : 2");

    expect(run.shown()).toStrictEqual([2, 5]);
    expect(run.told()).toBe(0);
  });

  it("shows the first section's count under First section only once the page shows two, and at once as either changes", () => {
    const run = setup();

    run.setApp("firstSection");
    expect(run.shown()).toStrictEqual([2, 5]);

    run.report("a", "1 : 2");
    expect(run.shown()).toStrictEqual([1, 5]);

    run.report("a", "3 : 4");
    expect(run.shown()).toStrictEqual([3, 5]);

    run.setApp("inbox");
    expect(run.shown()).toStrictEqual([2, 5]);
    expect(run.told()).toBe(3);
  });

  it("changes nothing shown on a poll while the page's two counts are held", () => {
    const run = setup();

    run.setApp("firstSection");
    run.report("a", "1 : 2");
    run.poll("a", { status: "ok", unreadCount: 7 });
    run.poll("a", { status: "failed", unreadCount: 7 });

    expect(run.shown()).toStrictEqual([1, 5]);
    expect(run.told()).toBe(1);
  });

  it("lets the two counts go, showing the feed's, for a report of one count or none, the view going, or the feed signed out", () => {
    const run = setup();

    run.setApp("firstSection");
    run.report("a", "1 : 2");
    run.report("a", "4");
    expect(run.shown()).toStrictEqual([2, 5]);

    run.report("a", "1 : 2");
    run.report("a", "");
    expect(run.shown()).toStrictEqual([2, 5]);

    run.report("a", "1 : 2");
    run.report("b", "0 : 5");
    run.drop(GMAIL_A);
    expect(run.shown()).toStrictEqual([2, 0]);

    run.poll("b", { status: "signedOut", unreadCount: null });
    expect(run.shown()).toStrictEqual([2, null]);

    run.poll("b", { status: "ok", unreadCount: 5 });
    expect(run.shown()).toStrictEqual([2, 5]);
  });

  it("shows no count signed out or not yet polled, whatever the page shows", () => {
    const run = setup();

    run.setApp("firstSection");
    run.poll("a", { status: "unknown", unreadCount: null });
    run.report("a", "1 : 2");

    expect(run.counts.mail("a")).toStrictEqual({
      status: "unknown",
      unreadCount: null,
    });
  });

  it("reads a profile's own preference over the app's, and the app's again once its own is cleared", () => {
    const run = setup();

    run.report("a", "1 : 2");
    run.report("b", "3 : 5");
    run.setOwn("b", "firstSection");
    expect(run.shown()).toStrictEqual([2, 3]);

    run.setApp("firstSection");
    run.setOwn("a", "inbox");
    expect(run.shown()).toStrictEqual([2, 3]);

    run.setOwn("a", undefined);
    expect(run.shown()).toStrictEqual([1, 3]);
  });

  it("tells its listeners only when a count shown changes, and gives the feed's status with it", () => {
    const run = setup();

    run.report("a", "1 : 2");
    run.setApp("inbox");
    run.poll("a", { status: "failed", unreadCount: 2 });
    expect(run.told()).toBe(0);
    expect(run.counts.mail("a")).toStrictEqual({
      status: "failed",
      unreadCount: 2,
    });

    run.poll("a", { status: "ok", unreadCount: 3 });
    expect(run.told()).toBe(1);
  });

  it("shows no count while unread badges are off, keeping the status, and every count again once on", () => {
    const run = setup();

    run.setApp("firstSection");
    run.report("a", "1 : 2");
    run.setBadges(false);
    expect(run.shown()).toStrictEqual([null, null]);
    expect(run.counts.mail("b").status).toBe("ok");

    run.poll("b", { status: "ok", unreadCount: 9 });
    expect(run.told()).toBe(2);

    run.setBadges(true);
    expect(run.shown()).toStrictEqual([1, 9]);
    expect(run.told()).toBe(3);
  });
});
