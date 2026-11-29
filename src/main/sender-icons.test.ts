import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { recordedLog } from "#core/log.fake.ts";
import { SENDER_ICON_MAX_AGE_MS } from "#core/sender-icons.ts";
import type {
  SenderIconAnswer,
  SenderIconFetcher,
  SenderIconStore,
} from "#platform/sender-icons.ts";

import { createSenderIcons, senderIconFileName } from "./sender-icons.ts";

const SERVICE = "https://icons.example/s2";
const START = 1_800_000_000_000;
const HOUR = 60 * 60 * 1000;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const PNG_URL = `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`;
const GIF = new TextEncoder().encode("GIF89a!");
const GIF_URL = `data:image/gif;base64,${Buffer.from(GIF).toString("base64")}`;

/** The service as a table of domains and answers; one missing answers 404. */
const fakeFetcher = (answers: Record<string, SenderIconAnswer | "offline">) => {
  const asked: string[] = [];
  const held: PromiseWithResolvers<boolean>["resolve"][] = [];
  let holding = false;
  let running = 0;
  let mostAtOnce = 0;

  const fetcher: SenderIconFetcher = {
    fetch: async (url) => {
      const domain = new URL(url).searchParams.get("domain") ?? "";

      asked.push(url);
      running += 1;
      mostAtOnce = Math.max(mostAtOnce, running);

      if (holding) {
        const { promise, resolve } = Promise.withResolvers<boolean>();

        held.push(resolve);
        await promise;
      }

      running -= 1;

      const answer = answers[domain] ?? { status: 404, body: GIF };

      if (answer === "offline") {
        throw new Error("net::ERR_INTERNET_DISCONNECTED");
      }

      return answer;
    },
  };

  return {
    fetcher,
    asked,
    domainsAsked: () =>
      asked.map((url) => new URL(url).searchParams.get("domain")),
    hold: () => {
      holding = true;
    },
    release: () => {
      holding = false;

      for (const resolve of held.splice(0)) {
        resolve(true);
      }
    },
    mostAtOnce: () => mostAtOnce,
  };
};

/** A folder in memory, each file written at the clock's time. */
const fakeStore = (now: () => number) => {
  const files = new Map<string, { bytes: Uint8Array; at: number }>();

  const store: SenderIconStore = {
    list: () =>
      Promise.resolve([...files].map(([name, { at }]) => ({ name, at }))),
    read: (name) => Promise.resolve(files.get(name)?.bytes),
    write: (name, bytes) => {
      files.set(name, { bytes, at: now() });

      return Promise.resolve();
    },
    remove: (name) => {
      files.delete(name);

      return Promise.resolve();
    },
  };

  return { store, files };
};

const ok = (body: Uint8Array): SenderIconAnswer => ({ status: 200, body });

const setUp = (
  answers: Record<string, SenderIconAnswer | "offline">,
  options: { limit?: number; concurrency?: number } = {}
) => {
  const service = fakeFetcher(answers);
  const disk = fakeStore(Date.now);
  const recorded = recordedLog();
  const make = () =>
    createSenderIcons({
      fetcher: service.fetcher,
      store: disk.store,
      service: SERVICE,
      log: recorded.log,
      ...options,
    });
  const icons = make();
  let changes = 0;

  icons.onChange(() => {
    changes += 1;
  });

  return {
    ...service,
    ...disk,
    icons,
    make,
    lines: recorded.lines,
    changes: () => changes,
  };
};

const settle = () => vi.runAllTimersAsync();

describe(createSenderIcons, () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: START });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks for a domain's icon once, tells its listeners once it is in, and answers with it from then on", async () => {
    const run = setUp({ "example.com": ok(PNG) });

    expect([
      run.icons.icons(["example.com"]),
      run.icons.icons(["example.com"]),
    ]).toStrictEqual([new Map(), new Map()]);
    await settle();

    expect(run.asked).toStrictEqual([`${SERVICE}?domain=example.com&sz=32`]);
    expect(run.changes()).toBe(1);
    expect(run.icons.icons(["example.com", "example.com"])).toStrictEqual(
      new Map([["example.com", PNG_URL]])
    );
    await settle();
    expect(run.asked).toHaveLength(1);
  });

  it("keeps each answer on disk under a digest of its domain, and a new run reads it from there", async () => {
    const run = setUp({ "example.com": ok(GIF) });

    run.icons.icons(["example.com"]);
    await settle();

    const name = senderIconFileName("example.com");

    expect([...run.files.keys()]).toStrictEqual([name]);
    expect(name).toMatch(/^[0-9a-f]{64}$/u);

    const next = run.make();

    next.icons(["example.com"]);
    await settle();
    expect(next.icons(["example.com"])).toStrictEqual(
      new Map([["example.com", GIF_URL]])
    );
    expect(run.asked).toHaveLength(1);
  });

  it("remembers a domain with no icon, a 404 or a page in place of an image, and asks it again neither this run nor the next", async () => {
    const run = setUp({
      "page.example": ok(new TextEncoder().encode("<!doctype html>")),
      "empty.example": ok(new Uint8Array()),
    });
    const domains = ["none.example", "page.example", "empty.example"];

    run.icons.icons(domains);
    await settle();

    expect(run.icons.icons(domains)).toStrictEqual(new Map());
    expect(run.changes()).toBe(0);
    expect(
      [...run.files.values()].map(({ bytes }) => bytes.length)
    ).toStrictEqual([0, 0, 0]);

    const next = run.make();

    next.icons(domains);
    await settle();
    expect(run.asked).toHaveLength(3);
  });

  it("asks again after 30 days, keeping the old icon until the new answer is in", async () => {
    const answers: Record<string, SenderIconAnswer> = {
      "example.com": ok(PNG),
    };
    const run = setUp(answers);

    run.icons.icons(["example.com"]);
    await settle();

    vi.setSystemTime(START + SENDER_ICON_MAX_AGE_MS - 1);
    run.icons.icons(["example.com"]);
    await settle();
    expect(run.asked).toHaveLength(1);

    answers["example.com"] = ok(GIF);
    vi.setSystemTime(START + SENDER_ICON_MAX_AGE_MS);
    expect(run.icons.icons(["example.com"])).toStrictEqual(
      new Map([["example.com", PNG_URL]])
    );
    await settle();
    expect(run.asked).toHaveLength(2);
    expect(run.icons.icons(["example.com"])).toStrictEqual(
      new Map([["example.com", GIF_URL]])
    );

    // A file kept past its 30 days is asked again in a new run too.
    vi.setSystemTime(START + 2 * SENDER_ICON_MAX_AGE_MS);

    const next = run.make();

    next.icons(["example.com"]);
    await settle();
    expect(run.asked).toHaveLength(3);
  });

  it("keeps no failure on disk, and asks again only an hour later", async () => {
    const run = setUp({
      "offline.example": "offline",
      "busy.example": { status: 503, body: new Uint8Array() },
      "slow.example": { status: 429, body: new Uint8Array() },
    });
    const domains = ["offline.example", "busy.example", "slow.example"];

    run.icons.icons(domains);
    await settle();
    expect(run.files.size).toBe(0);

    vi.setSystemTime(START + HOUR - 1);
    run.icons.icons(domains);
    await settle();
    expect(run.asked).toHaveLength(3);

    vi.setSystemTime(START + HOUR);
    run.icons.icons(domains);
    await settle();
    expect(run.asked).toHaveLength(6);
    expect(run.lines).toStrictEqual([]);
  });

  it("keeps at most the limit on disk, the oldest answers going first, and forgets them", async () => {
    const run = setUp(
      {
        "a.example": ok(PNG),
        "b.example": ok(PNG),
        "c.example": ok(PNG),
      },
      { limit: 2 }
    );

    for (const domain of ["a.example", "b.example", "c.example"]) {
      run.icons.icons([domain]);
      // oxlint-disable-next-line no-await-in-loop -- each answer written a moment apart
      await settle();
      vi.advanceTimersByTime(1000);
    }

    expect([...run.files.keys()].toSorted()).toStrictEqual(
      [
        senderIconFileName("b.example"),
        senderIconFileName("c.example"),
      ].toSorted()
    );
    expect(run.icons.icons(["a.example"])).toStrictEqual(new Map());
    await settle();
    expect(run.domainsAsked()).toStrictEqual([
      "a.example",
      "b.example",
      "c.example",
      "a.example",
    ]);
  });

  it("asks for a domain wanted again while it is being asked only once, and a few at a time", async () => {
    const domains = Array.from(
      { length: 10 },
      (_, index) => `d${index}.example`
    );
    const run = setUp(
      Object.fromEntries(domains.map((domain) => [domain, ok(PNG)])),
      { concurrency: 3 }
    );

    run.hold();
    run.icons.icons(domains);
    run.icons.icons(domains);
    await vi.advanceTimersByTimeAsync(0);
    expect(run.asked).toHaveLength(3);

    run.release();
    await settle();
    expect(run.mostAtOnce()).toBe(3);
    expect(run.domainsAsked().toSorted()).toStrictEqual(domains.toSorted());
    expect(run.icons.icons(domains).size).toBe(10);
    // The listeners hear of the whole batch at once.
    expect(run.changes()).toBe(1);
  });

  it("never asks for, nor writes, a domain that is no host name", async () => {
    const run = setUp({});

    expect(
      run.icons.icons([
        "../../etc/passwd",
        'example.com"] *',
        "localhost",
        "EXAMPLE.com",
        "",
      ])
    ).toStrictEqual(new Map());
    await settle();
    expect(run.asked).toStrictEqual([]);
    expect(run.files.size).toBe(0);
  });

  it("takes a body too large for any icon as none, and logs nothing of a domain when the disk fails", async () => {
    const big = new Uint8Array(64 * 1024 + 1);

    big.set(PNG);

    const run = setUp({ "big.example": ok(big), "example.com": ok(PNG) });

    run.store.write = () =>
      Promise.reject(
        Object.assign(new Error("ENOSPC: no space left, write 'example.com'"), {
          code: "ENOSPC",
        })
      );
    run.icons.icons(["big.example", "example.com"]);
    await settle();

    expect(run.icons.icons(["big.example", "example.com"])).toStrictEqual(
      new Map([["example.com", PNG_URL]])
    );
    expect(run.lines).toStrictEqual([
      "sender-icon-write-failed error=ENOSPC",
      "sender-icon-write-failed error=ENOSPC",
    ]);
  });
});
