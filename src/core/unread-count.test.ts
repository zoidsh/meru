import { describe, expect, it } from "vitest";

import { parseNavCount, shownUnread } from "./unread-count.ts";

describe(parseNavCount, () => {
  it("reads Gmail's two counts as the first section's and the inbox's, and one as the inbox's", () => {
    expect(
      ["11", "0 : 1", "1 : 2", "10 : 11", "1,234 : 2,345"].map(parseNavCount)
    ).toStrictEqual([
      { inbox: 11 },
      { first: 0, inbox: 1 },
      { first: 1, inbox: 2 },
      { first: 10, inbox: 11 },
      { first: 1234, inbox: 2345 },
    ]);
  });

  it("reads a part with no digit as 0", () => {
    expect(parseNavCount(" : 3")).toStrictEqual({ first: 0, inbox: 3 });
  });

  it("reads nothing from no text, text with no digit, or a number past the safe range", () => {
    expect(
      ["", "Inbox", " : ", "99999999999999999 : 1", "1 : 2 : 3"].map(
        parseNavCount
      )
    ).toStrictEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});

describe(shownUnread, () => {
  const feed = { status: "ok", unreadCount: 2 } as const;
  const split = { first: 1, inbox: 2 };

  it("shows the feed's count for the inbox, whatever the page read", () => {
    expect([
      shownUnread({ section: "inbox", feed, split }),
      shownUnread({ section: "inbox", feed, split: undefined }),
    ]).toStrictEqual([2, 2]);
  });

  it("shows the first section's count once the page read two, else the feed's", () => {
    expect([
      shownUnread({ section: "firstSection", feed, split }),
      shownUnread({ section: "firstSection", feed, split: undefined }),
    ]).toStrictEqual([1, 2]);
  });

  it("shows the first section's count through a failed poll, which keeps the last count", () => {
    expect(
      shownUnread({
        section: "firstSection",
        feed: { status: "failed", unreadCount: 2 },
        split,
      })
    ).toBe(1);
  });

  it("shows no count signed out or not yet polled, whatever the page read", () => {
    expect([
      shownUnread({
        section: "firstSection",
        feed: { status: "signedOut", unreadCount: null },
        split,
      }),
      shownUnread({
        section: "firstSection",
        feed: { status: "unknown", unreadCount: null },
        split,
      }),
      shownUnread({
        section: "inbox",
        feed: { status: "unknown", unreadCount: null },
        split: undefined,
      }),
    ]).toStrictEqual([null, null, null]);
  });
});
