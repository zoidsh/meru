import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { APPS } from "#core/apps.ts";
import { recordInto } from "#core/log.fake.ts";
import { BLANK_WINDOW_LIMIT_MS, SIGN_IN_ORIGINS } from "#core/window-open.ts";
import type { WindowOpenAnswer } from "#platform/content-view.ts";

import { createWindowOpenRouting } from "./window-open-routing.ts";

const FROM = { profileId: "a", tabId: "gmail" };
const SIGN_IN = "https://accounts.google.com/v3/signin/identifier";
const CALENDAR = "https://calendar.google.com/calendar/r";
const ELSEWHERE = "https://example.com/page";
const SCRIPTED = { disposition: "new-window", features: "width=500" } as const;

const setup = () => {
  const opened: string[] = [];
  const tabs: string[] = [];
  const logged: string[] = [];
  const stored: (string | undefined)[] = [];
  const routing = createWindowOpenRouting({
    apps: () => APPS,
    appOpening: () => ({ openAppsInMeru: true, appsInDefaultBrowser: [] }),
    signInOrigins: SIGN_IN_ORIGINS,
    systemBrowser: {
      open: (url) => {
        opened.push(url);

        return Promise.resolve();
      },
    },
    openerApp: () => "gmail",
    openAsTab: (_from, app, url, how) => {
      tabs.push(`${app.id} ${url} ${how}`);

      return Promise.resolve();
    },
    takeLink: () => false,
    addProfile: () => Promise.resolve(),
    storeMailbox: (_profileId, delegatedAccountId) => {
      stored.push(delegatedAccountId);

      return Promise.resolve();
    },
    log: recordInto(logged),
  });

  return { routing, opened, tabs, logged, stored };
};

/** Opens a blank pop-up and holds it; `closed` counts the times main closed it. */
const openBlank = (
  routing: ReturnType<typeof setup>["routing"],
  isOpen = () => true
) => {
  const answer: WindowOpenAnswer = routing.onWindowOpen(
    FROM,
    "about:blank",
    SCRIPTED
  );

  if (typeof answer !== "object") {
    throw new TypeError(`Answered ${answer}, not a blank window`);
  }

  const held = { closed: 0 };
  const navigate = answer.hold(() => {
    held.closed += 1;

    return isOpen();
  });

  return { held, navigate };
};

describe("a blank pop-up", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("is kept as a window when it goes to sign-in, and never closed", () => {
    const { routing, opened, tabs } = setup();
    const { held, navigate } = openBlank(routing);

    expect(navigate(SIGN_IN)).toBe("allow");
    vi.advanceTimersByTime(BLANK_WINDOW_LIMIT_MS * 2);

    expect([held.closed, opened, tabs]).toStrictEqual([0, [], []]);
  });

  it("opens another Google app's URL as that app's tab, as a pop-up to it would", () => {
    const { routing, opened, tabs } = setup();
    const { navigate } = openBlank(routing);

    expect(navigate(CALENDAR)).toBe("deny");
    expect([opened, tabs]).toStrictEqual([
      [],
      [`calendar ${CALENDAR} foreground`],
    ]);
  });

  it("hands an outside URL to the default browser", () => {
    const { routing, opened, tabs } = setup();
    const { navigate } = openBlank(routing);

    expect(navigate(ELSEWHERE)).toBe("deny");
    expect([opened, tabs]).toStrictEqual([[ELSEWHERE], []]);
  });

  it("routes nothing and opens nothing until it navigates", () => {
    const { routing, opened, tabs } = setup();

    openBlank(routing);

    expect([opened, tabs]).toStrictEqual([[], []]);
  });

  it("is closed unseen, and logged, when it never navigates", () => {
    const { routing, logged } = setup();
    const { held } = openBlank(routing);

    vi.advanceTimersByTime(BLANK_WINDOW_LIMIT_MS - 1);
    expect(held.closed).toBe(0);
    vi.advanceTimersByTime(1);

    expect([held.closed, logged.at(-1)]).toStrictEqual([
      1,
      "blank-window-unused",
    ]);
  });

  it("logs nothing for one the page closed itself", () => {
    const { routing, logged } = setup();

    openBlank(routing, () => false);
    vi.advanceTimersByTime(BLANK_WINDOW_LIMIT_MS);

    expect(logged.filter((line) => line.startsWith("blank"))).toStrictEqual([]);
  });

  it("closes one sent to another blank page", () => {
    const { routing } = setup();
    const { navigate } = openBlank(routing);

    expect(navigate("about:blank")).toBe("deny");
  });
});

describe("a delegated mailbox", () => {
  const DELEGATED = "https://mail.google.com/mail/u/0/d/AEIkF2wX-abc";
  const OWNER = "https://mail.google.com/mail/u/0/";

  it("opens no window for the mailbox Gmail's account menu switches to, loading it in Gmail's tab and keeping its id", () => {
    const { routing, tabs, stored } = setup();

    expect(routing.onWindowOpen(FROM, DELEGATED, SCRIPTED)).toBe("deny");
    expect(routing.onWindowOpen(FROM, OWNER, SCRIPTED)).toBe("deny");

    expect(tabs).toStrictEqual([
      `gmail ${DELEGATED} foreground`,
      `gmail ${OWNER} foreground`,
    ]);
    expect(stored).toStrictEqual(["AEIkF2wX-abc", undefined]);
  });

  it("switches from a blank pop-up the page sends there", () => {
    vi.useFakeTimers();

    const { routing, tabs, stored } = setup();
    const { navigate } = openBlank(routing);

    expect(navigate(DELEGATED)).toBe("deny");
    expect([tabs, stored]).toStrictEqual([
      [`gmail ${DELEGATED} foreground`],
      ["AEIkF2wX-abc"],
    ]);
    vi.useRealTimers();
  });

  it("routes a middle click on it as any pop-out's, storing nothing", () => {
    const { routing, tabs, stored } = setup();

    expect(
      routing.onWindowOpen(FROM, DELEGATED, {
        disposition: "background-tab",
        features: "",
      })
    ).toBe("allow");
    expect([tabs, stored]).toStrictEqual([[], []]);
  });
});
