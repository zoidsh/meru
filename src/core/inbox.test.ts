import { describe, expect, it } from "vitest";

import type { FeedEntry } from "./feed.ts";
import {
  INBOX_ROW_CAP,
  WAIT_LIMIT,
  afterRead,
  dateForm,
  expired,
  iconSenders,
  inboxKey,
  inboxRows,
  newRechecks,
  recheckAsked,
  sendersText,
} from "./inbox.ts";
import type { Wait } from "./inbox.ts";

const entry = (id: string, issued: number): FeedEntry => ({
  id,
  link: `https://mail.google.com/mail/u/0?message_id=${id}`,
  subject: `Subject ${id}`,
  summary: `Summary ${id}`,
  senderName: `Sender ${id}`,
  senderAddress: `${id}@example.com`,
  contributors: [],
  issued,
});

const ids = (rows: ReturnType<typeof inboxRows>) =>
  rows.map((row) => `${row.profileId}/${row.messageId}`);

describe(inboxRows, () => {
  it("merges every profile's mail newest first, each tie in the profiles' order and then the feed's", () => {
    expect(
      ids(
        inboxRows(
          [
            {
              id: "a",
              entries: [entry("a3", 30), entry("a1", 10), entry("a2", 10)],
            },
            { id: "b", entries: [entry("b4", 40), entry("b1", 10)] },
          ],
          new Map()
        )
      )
    ).toStrictEqual(["b/b4", "a/a3", "a/a1", "a/a2", "b/b1"]);
  });

  it("carries what a row shows and no link", () => {
    const contributors = [{ name: "Ben Ng", address: "ben@example.com" }];
    const [row] = inboxRows(
      [{ id: "a", entries: [{ ...entry("a1", 10), contributors }] }],
      new Map()
    );

    expect(row).toStrictEqual({
      profileId: "a",
      messageId: "a1",
      senderName: "Sender a1",
      senderAddress: "a1@example.com",
      contributors,
      subject: "Subject a1",
      summary: "Summary a1",
      issued: 10,
      waiting: null,
    });
  });

  it("marks a waiting row of its own profile only", () => {
    expect(
      inboxRows(
        [
          { id: "a", entries: [entry("ff", 20)] },
          { id: "b", entries: [entry("ff", 10)] },
        ],
        new Map([[inboxKey("a", "ff"), { action: "markAsSpam" as const }]])
      ).map((row) => [inboxKey(row.profileId, row.messageId), row.waiting])
    ).toStrictEqual([
      ["a/ff", "markAsSpam"],
      ["b/ff", null],
    ]);
  });

  it("keeps the newest rows up to the cap", () => {
    const profiles = Array.from({ length: 30 }, (_unused, profile) => ({
      id: `p${profile}`,
      entries: Array.from({ length: 20 }, (_entry, index) =>
        entry(`m${index}`, profile * 20 + index)
      ),
    }));
    const rows = inboxRows(profiles, new Map());

    expect(rows).toHaveLength(INBOX_ROW_CAP);
    expect(rows[0]?.issued).toBe(599);
    expect(rows.at(-1)?.issued).toBe(600 - INBOX_ROW_CAP);
  });
});

const ADA = { senderName: "Ada Lovelace", senderAddress: "ada@example.com" };

describe(sendersText, () => {
  it("names one sender by the whole name, the tooltip with the address", () => {
    expect(sendersText({ ...ADA, contributors: [] }, ", ")).toStrictEqual({
      line: "Ada Lovelace",
      title: "Ada Lovelace <ada@example.com>",
    });
  });

  it("names one sender with no name by the whole address, alone in the tooltip", () => {
    expect(
      sendersText(
        { senderName: "", senderAddress: "ada@example.com", contributors: [] },
        ", "
      )
    ).toStrictEqual({ line: "ada@example.com", title: "ada@example.com" });
  });

  it("names several senders by their first names, one with no name by its address's local part", () => {
    expect(
      sendersText(
        {
          ...ADA,
          contributors: [
            { name: "Ben Ng", address: "ben@example.com" },
            { name: "", address: "cy@example.com" },
          ],
        },
        ", "
      )
    ).toStrictEqual({
      line: "Ada, Ben, cy",
      title:
        "Ada Lovelace <ada@example.com>, Ben Ng <ben@example.com>, cy@example.com",
    });
  });

  it("takes a first name after leading whitespace", () => {
    expect(
      sendersText(
        {
          ...ADA,
          contributors: [{ name: " \tBen Ng", address: "ben@example.com" }],
        },
        ", "
      ).line
    ).toBe("Ada, Ben");
  });

  it("uses a nameless address with no @ whole", () => {
    expect(
      sendersText(
        { ...ADA, contributors: [{ name: "", address: "postmaster" }] },
        ", "
      ).line
    ).toBe("Ada, postmaster");
  });

  it("puts the joiner it is given between senders", () => {
    expect(
      sendersText(
        { ...ADA, contributors: [{ name: "Ben", address: "ben@example.com" }] },
        "、"
      )
    ).toStrictEqual({
      line: "Ada、Ben",
      title: "Ada Lovelace <ada@example.com>、Ben <ben@example.com>",
    });
  });
});

describe(iconSenders, () => {
  it("is the author and the first two contributors", () => {
    expect(
      iconSenders({
        ...ADA,
        contributors: ["ben", "cy", "dee"].map((name) => ({
          name,
          address: `${name}@example.com`,
        })),
      }).map(({ address }) => address)
    ).toStrictEqual(["ada@example.com", "ben@example.com", "cy@example.com"]);
  });
});

const checking = (
  profileId: string,
  extra: Partial<Extract<Wait, { phase: "checking" }>> = {}
): Wait => ({
  action: "archive",
  profileId,
  phase: "checking",
  endedAt: 100,
  reads: 0,
  ...extra,
});

/** What each wait came to: its key and end, or its key and what is left of it. */
const outcome = ({ waits, ended }: ReturnType<typeof afterRead>) => ({
  left: Object.fromEntries(waits),
  ended: ended.map(({ key, end }) => [key, end]),
});

describe(afterRead, () => {
  const waits = new Map<string, Wait>([
    [
      inboxKey("a", "01"),
      { action: "delete", profileId: "a", phase: "running" },
    ],
    [inboxKey("a", "02"), checking("a")],
    [inboxKey("b", "03"), checking("b")],
  ]);

  it("lets no poll that started before the request ended decide", () => {
    expect(
      outcome(afterRead(waits, "a", 99, new Set(["01", "02"])))
    ).toStrictEqual({ left: Object.fromEntries(waits), ended: [] });
  });

  it("counts a poll that started in the millisecond the request ended, which a stale read can only send to the recheck", () => {
    expect(
      outcome(afterRead(waits, "a", 100, new Set(["01", "02"]))).left["a/02"]
    ).toStrictEqual(checking("a", { reads: 1 }));
  });

  it("ends a wait as gone at the first counting read without the message, keeping the running one and another profile's", () => {
    expect(outcome(afterRead(waits, "a", 150, new Set(["01"])))).toStrictEqual({
      left: {
        "a/01": waits.get("a/01"),
        "b/03": waits.get("b/03"),
      },
      ended: [["a/02", "gone"]],
    });
  });

  it("wants a recheck after the first counting read with the message, and lets another read that lists it decide nothing until the recheck is asked for", () => {
    const { waits: after } = afterRead(waits, "a", 150, new Set(["02"]));

    expect([
      after.get("a/02"),
      newRechecks(waits, after),
      outcome(afterRead(after, "a", 9000, new Set(["02"]))).ended,
    ]).toStrictEqual([checking("a", { reads: 1 }), ["a/02"], []]);
  });

  it("ends a rechecked wait as refused when the read from the recheck still lists it, as gone when it does not, and lets an earlier read that lists it decide nothing", () => {
    const rechecking = new Map([
      [inboxKey("a", "02"), checking("a", { reads: 1, recheckAt: 2150 })],
    ]);

    expect([
      outcome(afterRead(rechecking, "a", 2150, new Set(["02"]))).ended,
      outcome(afterRead(rechecking, "a", 2150, new Set())).ended,
      outcome(afterRead(rechecking, "a", 1000, new Set())).ended,
      outcome(afterRead(rechecking, "a", 1000, new Set(["02"]))),
    ]).toStrictEqual([
      [["a/02", "refused"]],
      [["a/02", "gone"]],
      [["a/02", "gone"]],
      { left: Object.fromEntries(rechecking), ended: [] },
    ]);
  });

  it("decides nothing at a failed poll", () => {
    expect(outcome(afterRead(waits, "a", 150, "failed"))).toStrictEqual({
      left: Object.fromEntries(waits),
      ended: [],
    });
  });

  it("ends every wait of a signed-out profile, the running one too, and no other's", () => {
    expect(outcome(afterRead(waits, "a", 50, "signedOut"))).toStrictEqual({
      left: { "b/03": waits.get("b/03") },
      ended: [
        ["a/01", "signedOut"],
        ["a/02", "signedOut"],
      ],
    });
  });
});

describe(recheckAsked, () => {
  it("stamps the time the recheck was asked for on the waits named that want one, and on no other", () => {
    const waits = new Map<string, Wait>([
      [inboxKey("a", "01"), checking("a", { reads: 1 })],
      [inboxKey("a", "02"), checking("a", { reads: 1 })],
      [inboxKey("a", "03"), checking("a")],
      [inboxKey("a", "04"), checking("a", { reads: 1, recheckAt: 500 })],
    ]);

    expect(
      Object.fromEntries(recheckAsked(waits, ["a/01", "a/03", "a/04"], 2150))
    ).toStrictEqual({
      "a/01": checking("a", { reads: 1, recheckAt: 2150 }),
      "a/02": checking("a", { reads: 1 }),
      "a/03": checking("a"),
      "a/04": checking("a", { reads: 1, recheckAt: 500 }),
    });
  });
});

describe(expired, () => {
  const waits = new Map<string, Wait>([
    [
      inboxKey("a", "01"),
      { action: "delete", profileId: "a", phase: "running" },
    ],
    [inboxKey("a", "02"), checking("a")],
    [inboxKey("b", "03"), checking("b", { endedAt: 5000 })],
    [inboxKey("a", "04"), checking("a", { reads: 1, recheckAt: 2100 })],
  ]);

  it("ends a wait 30 s past its request as unconfirmed with no read, as refused once a read listed its message, and no running one or later one", () => {
    expect([
      outcome(expired(waits, 100 + WAIT_LIMIT - 1)).ended,
      outcome(expired(waits, 100 + WAIT_LIMIT)),
    ]).toStrictEqual([
      [],
      {
        left: { "a/01": waits.get("a/01"), "b/03": waits.get("b/03") },
        ended: [
          ["a/02", "unconfirmed"],
          ["a/04", "refused"],
        ],
      },
    ]);
  });
});

describe(dateForm, () => {
  const now = new Date(2026, 10, 17, 14, 0);

  it("writes the time today, the day this year and the date before it, by the local clock", () => {
    expect(
      [
        new Date(2026, 10, 17, 0, 1),
        new Date(2026, 10, 16, 23, 59),
        new Date(2026, 0, 1),
        new Date(2025, 11, 31, 23, 59),
        new Date(2025, 10, 17, 14),
      ].map((date) => dateForm(date.getTime(), now))
    ).toStrictEqual(["time", "day", "day", "date", "date"]);
  });
});
