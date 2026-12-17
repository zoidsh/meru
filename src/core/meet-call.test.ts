import { describe, expect, it } from "vitest";

import { APPS } from "./apps.ts";
import { focusMeetTab, followMeetOrder, meetTabs } from "./meet-call.ts";
import { gmailTab, newProfile } from "./state.ts";
import type { State, Tab } from "./state.ts";
import { tabKey } from "./tabs.ts";
import type { TabKey } from "./tabs.ts";

const tab = (id: string, app: string): Tab => ({
  id,
  app,
  url: `https://${app}.google.com/`,
  title: id,
});

/** Profile `p` with Gmail, Meet tabs `m1` and `m2` and Calendar `c`; `q` with Meet `m3`. */
const state: State = {
  version: 1,
  profiles: [
    {
      ...newProfile("p", "Default"),
      tabs: [
        gmailTab(),
        tab("m1", "meet"),
        tab("m2", "meet"),
        tab("c", "calendar"),
      ],
      selectedTabId: "gmail",
    },
    {
      ...newProfile("q", "Work"),
      tabs: [gmailTab(), tab("m3", "meet")],
      selectedTabId: "gmail",
    },
  ],
  selectedProfileId: "p",
};

const key = (profileId: string, tabId: string): TabKey => ({
  profileId,
  tabId,
});

const keys = (list: readonly TabKey[]) => list.map(tabKey);

describe(meetTabs, () => {
  it("counts a tab whose page is on Meet, home and meetings alike, in every profile", () => {
    const pages: Record<string, string> = {
      "p/gmail": "https://mail.google.com/mail/u/0/",
      "p/m1": "https://meet.google.com/",
      "p/m2": "https://meet.google.com/abc-defg-hij",
      "q/m3": "https://meet.google.com/landing",
    };

    expect(
      keys(meetTabs(APPS, state, (each) => pages[tabKey(each)]))
    ).toStrictEqual(["p/m1", "p/m2", "q/m3"]);
  });

  it("counts no tab without a page, asleep or never loaded", () => {
    expect(meetTabs(APPS, state, () => {})).toStrictEqual([]);
  });

  it("goes by the page's URL, not the tab's app", () => {
    const pages: Record<string, string> = {
      "p/m1": "https://calendar.google.com/",
      "p/c": "https://meet.google.com/abc-defg-hij",
    };

    expect(
      keys(meetTabs(APPS, state, (each) => pages[tabKey(each)]))
    ).toStrictEqual(["p/c"]);
  });

  it("counts no page before it has a URL", () => {
    expect(meetTabs(APPS, state, () => "")).toStrictEqual([]);
  });
});

describe(followMeetOrder, () => {
  it("keeps the order tabs began to count in, appending the new", () => {
    const first = followMeetOrder([], [key("p", "m2")]);
    const next = followMeetOrder(first, [key("p", "m1"), key("p", "m2")]);

    expect(keys(next)).toStrictEqual(["p/m2", "p/m1"]);
  });

  it("drops a tab that stopped counting, and appends it when it counts again", () => {
    const order = [key("p", "m1"), key("p", "m2")];
    const gone = followMeetOrder(order, [key("p", "m2")]);

    expect(keys(gone)).toStrictEqual(["p/m2"]);
    expect(
      keys(followMeetOrder(gone, [key("p", "m1"), key("p", "m2")]))
    ).toStrictEqual(["p/m2", "p/m1"]);
  });
});

describe(focusMeetTab, () => {
  it("moves the tab last", () => {
    const order = [key("p", "m1"), key("p", "m2"), key("q", "m3")];

    expect(keys(focusMeetTab(order, key("p", "m1")))).toStrictEqual([
      "p/m2",
      "q/m3",
      "p/m1",
    ]);
  });

  it("leaves the order alone for a tab that does not count", () => {
    const order = [key("p", "m1"), key("p", "m2")];

    expect(keys(focusMeetTab(order, key("p", "c")))).toStrictEqual([
      "p/m1",
      "p/m2",
    ]);
  });
});
