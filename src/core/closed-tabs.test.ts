import { describe, expect, it } from "vitest";

import { APPS, findApp } from "./apps.ts";
import {
  CLOSED_TABS_KEPT,
  canReopen,
  closedTab,
  openableClosed,
  recordClosed,
  reopenClosedTab,
  reopenIndex,
  reopensIn,
  takeClosed,
} from "./closed-tabs.ts";
import type { ClosedTab } from "./closed-tabs.ts";
import { gmailTab, isTab, newProfile } from "./state.ts";
import type { Profile, State, Tab } from "./state.ts";
import { closeTabsBelow } from "./tab-menu.ts";
import { newTabId } from "./tabs.ts";

const tab = (id: string, app: string): Tab => ({
  id,
  app,
  url: `https://${app}.google.com/${id}`,
  title: id,
});

const entry = (
  app: string,
  index: number,
  url = `https://${app}.google.com/`
): ClosedTab => ({
  app,
  url,
  title: app,
  index,
});

const state = (tabs: Profile["tabs"], more: Partial<Profile> = {}): State => ({
  version: 1,
  profiles: [
    {
      ...newProfile("p", "Default"),
      tabs,
      selectedTabId: "gmail",
      ...more,
    },
  ],
  selectedProfileId: "p",
});

const profileOf = (current: State | undefined) => current?.profiles[0];

const tabIds = (current: State | undefined) =>
  profileOf(current)
    ?.tabs.filter(isTab)
    .map((each) => each.id);

const app = (id: string) => {
  const found = findApp(APPS, id);

  if (!found) {
    throw new Error(`No app ${id}`);
  }

  return found;
};

describe(closedTab, () => {
  it("keeps the app, the page's URL, the title, the index and only the Sleep When Idle and Open at Launch that were on", () => {
    expect([
      closedTab(
        {
          tab: {
            ...tab("c", "calendar"),
            sleepWhenIdle: true,
            openAtLaunch: true,
            ownWindow: true,
            windowBounds: { x: 1, y: 2, width: 3, height: 4 },
          },
          index: 2,
        },
        "https://calendar.google.com/next"
      ),
      closedTab(
        {
          tab: {
            ...tab("d", "drive"),
            sleepWhenIdle: false,
            openAtLaunch: "yes",
          },
          index: 0,
        },
        "https://drive.google.com/d"
      ),
    ]).toStrictEqual([
      {
        app: "calendar",
        url: "https://calendar.google.com/next",
        title: "c",
        index: 2,
        sleepWhenIdle: true,
        openAtLaunch: true,
      },
      { app: "drive", url: "https://drive.google.com/d", title: "d", index: 0 },
    ]);
  });
});

describe(recordClosed, () => {
  it("keeps the newest 25, dropping the oldest as a 26th is recorded", () => {
    const full = Array.from({ length: CLOSED_TABS_KEPT }, (_, index) =>
      entry("drive", index)
    );
    const next = recordClosed(full, [entry("docs", 99)]);

    expect([
      next.length,
      next[0]?.index,
      next.at(-1),
      recordClosed([], [entry("drive", 1), entry("docs", 2)]).map(
        ({ app: each }) => each
      ),
    ]).toStrictEqual([
      CLOSED_TABS_KEPT,
      1,
      entry("docs", 99),
      ["drive", "docs"],
    ]);
  });
});

describe("whether an entry can be reopened", () => {
  const list = [entry("drive", 1), entry("docs", 2), entry("sheets", 3)];

  it("drops the newest entries that cannot open now, from the newest end only", () => {
    expect([
      openableClosed(list, (each) => each !== "sheets" && each !== "drive").map(
        ({ app: each }) => each
      ),
      openableClosed(list, () => true),
      openableClosed(list, () => false),
    ]).toStrictEqual([["drive", "docs"], list, []]);
  });

  it("is one test, true while any entry can open, false for none or an empty list", () => {
    expect([
      canReopen(list, (each) => each === "drive"),
      canReopen(list, () => false),
      canReopen([], () => true),
    ]).toStrictEqual([true, false, false]);
  });

  it("takes the newest that can open, leaving the older ones and dropping the newer that cannot", () => {
    const taken = takeClosed(list, (each) => each !== "sheets");

    expect([
      taken?.entry.app,
      taken?.rest.map(({ app: each }) => each),
      takeClosed(list, () => false),
    ]).toStrictEqual(["docs", ["drive"], undefined]);
  });
});

describe(reopenIndex, () => {
  it("clamps an index past the end to the end", () => {
    const profile = profileOf(state([gmailTab(), tab("c", "calendar")]));

    expect(
      profile && [reopenIndex(profile, 1), reopenIndex(profile, 9)]
    ).toStrictEqual([1, 2]);
  });

  it("puts an index inside a split's box right after the box's last tab", () => {
    const profile = profileOf(
      state(
        [gmailTab(), tab("a", "calendar"), tab("b", "drive"), tab("c", "docs")],
        {
          splits: [
            {
              root: {
                direction: "row",
                children: [
                  { size: 0.5, pane: "a" },
                  { size: 0.5, pane: "b" },
                ],
              },
            },
          ],
        }
      )
    );

    expect(
      profile && [
        reopenIndex(profile, 1),
        reopenIndex(profile, 2),
        reopenIndex(profile, 3),
      ]
    ).toStrictEqual([1, 3, 3]);
  });
});

describe(reopenClosedTab, () => {
  it("puts back a plain tab at its place, selected, with a new id and only what it recorded", () => {
    const current = state([gmailTab(), tab("c", "calendar")]);
    const next = reopenClosedTab(
      current,
      "p",
      {
        ...entry("drive", 1, "https://drive.google.com/x"),
        sleepWhenIdle: true,
      },
      "new"
    );

    expect([
      tabIds(next),
      profileOf(next)?.selectedTabId,
      profileOf(next)?.tabs[1],
    ]).toStrictEqual([
      ["gmail", "new", "c"],
      "new",
      {
        id: "new",
        app: "drive",
        url: "https://drive.google.com/x",
        title: "drive",
        sleepWhenIdle: true,
      },
    ]);
  });

  it("gives Gmail its own id and an unpinned key, so it is not read as pinned", () => {
    const next = reopenClosedTab(
      state([tab("c", "calendar")]),
      "p",
      entry("gmail", 0),
      newTabId(app("gmail"), () => "unused")
    );

    expect(profileOf(next)?.tabs[0]).toStrictEqual({
      id: "gmail",
      app: "gmail",
      url: "https://gmail.google.com/",
      title: "gmail",
      pinned: false,
    });
  });

  it("changes nothing for a profile not listed", () => {
    expect(
      reopenClosedTab(state([]), "q", entry("drive", 0), "new")
    ).toBeUndefined();
  });
});

describe(reopensIn, () => {
  it("names the profile's Gmail tab for a Gmail entry, which uses it up, and none for an app with many tabs", () => {
    const profile = profileOf(
      state([{ ...gmailTab(), pinned: false }, tab("c", "calendar")])
    );

    expect(
      profile && [
        reopensIn(profile, app("gmail")),
        reopensIn(profile, app("calendar")),
        reopensIn({ tabs: [] }, app("gmail")),
      ]
    ).toStrictEqual(["gmail", undefined, undefined]);
  });
});

describe("Close Tabs Below, then Reopen each time", () => {
  it("brings the tabs back from the bottom up, to the order they had", () => {
    const start = state(
      [
        gmailTab(),
        tab("a", "calendar"),
        tab("b", "drive"),
        tab("c", "docs"),
        tab("d", "sheets"),
      ],
      { selectedTabId: "a" }
    );
    const closed = closeTabsBelow(start, { profileId: "p", tabId: "a" }, true);
    let list = recordClosed(
      [],
      closed?.removed.map((removed) => closedTab(removed, removed.tab.url)) ??
        []
    );
    let current = closed?.state;

    for (const id of ["d2", "c2", "b2"]) {
      const taken = takeClosed(list, () => true);

      current &&= taken && reopenClosedTab(current, "p", taken.entry, id);
      list = taken?.rest ?? [];
    }

    expect([
      tabIds(closed?.state),
      profileOf(current)
        ?.tabs.filter(isTab)
        .map((each) => each.app),
      list,
    ]).toStrictEqual([
      ["gmail", "a"],
      ["gmail", "calendar", "drive", "docs", "sheets"],
      [],
    ]);
  });
});
