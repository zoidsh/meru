import { describe, expect, it } from "vitest";

import { APPS } from "#core/apps.ts";
import type { App } from "#core/apps.ts";
import { bookmarks } from "#core/bookmarks.ts";
import type { Capability } from "#core/entitlement.ts";
import { recordedLog, silentLog } from "#core/log.fake.ts";
import type { Log } from "#core/log.ts";
import type { Overlay } from "#core/overlay.ts";
import type { OpenAppsIn } from "#core/settings.ts";
import { gmailTab, linksTab, newProfile } from "#core/state.ts";
import type { State, Tab } from "#core/state.ts";
import type { OpenedTab } from "#core/tabs.ts";
import type { Size } from "#core/window-bounds.ts";

import { createOpenApp } from "./open-app.ts";
import { createProfiles } from "./profiles.ts";

const two: State = {
  version: 1,
  profiles: [newProfile("a", "Default"), newProfile("b", "Work")],
  selectedProfileId: "b",
};

const setup = (
  initial?: Overlay,
  start: State = two,
  pageSize?: Size,
  pages: Partial<Record<string, string>> = {},
  /**
   * The apps Tabs & Google Apps sends to the default browser, for every
   * profile or by profile.
   */
  inBrowser: readonly string[] | ReadonlyMap<string, readonly string[]> = []
) => {
  let state = start;
  let open = initial;
  const events: unknown[] = [];
  const openApp = createOpenApp({
    apps: APPS,
    opensInMeru: (app, profileId) =>
      !(
        inBrowser instanceof Map ? (inBrowser.get(profileId) ?? []) : inBrowser
      ).includes(app.id),
    systemBrowser: {
      open: (url) => {
        events.push(["browser", url]);

        return Promise.resolve();
      },
    },
    state: () => state,
    overlays: {
      open: (next) => {
        open = next;
        events.push(["open", next]);
      },
      close: () => {
        open = undefined;
        events.push(["close"]);
      },
      current: () => open,
    },
    openTab: (profileId, app, url, _after, split) => {
      events.push(["tab", profileId, app.id, url, ...(split ? [split] : [])]);

      return Promise.resolve(undefined);
    },
    // Tab views' own test proves the tab loading it.
    takeLink: (profileId, app, url) => {
      const profile = state.profiles.find(({ id }) => id === profileId);
      const tab = profile && linksTab(profile, app.id);

      if (tab) {
        events.push(["links tab", tab.id, url]);
      }

      return tab !== undefined;
    },
    splitTab: (key, direction) => {
      events.push(["split", key, direction]);

      return Promise.resolve();
    },
    selectTab: (key) => {
      events.push(["select", key.tabId]);

      return Promise.resolve();
    },
    showOwnWindow: (key) => {
      events.push(["own window", key.tabId]);
    },
    removeBookmark: (profileId, id) => {
      state = {
        ...state,
        profiles: state.profiles.map((profile) =>
          profile.id === profileId
            ? {
                ...profile,
                bookmarks: bookmarks(state, profileId).filter(
                  (bookmark) => bookmark.id !== id
                ),
              }
            : profile
        ),
      };

      return Promise.resolve();
    },
    pageUrl: (key) => pages[key.tabId],
    pageSize: () => pageSize ?? { width: 1000, height: 700 },
    clock: () => 0,
    log: silentLog,
  });

  return { openApp, events, state: () => state };
};

const WEEK = "https://calendar.google.com/calendar/u/0/r/week";
const DOC = "https://docs.google.com/document/d/abc/edit";
const SHEET = "https://docs.google.com/spreadsheets/d/xyz/edit";

/** Profile `a` with tabs at the week, in the main window, and the doc, in its own; and a bookmark of each and of a sheet. */
const withBookmarks: State = {
  version: 1,
  profiles: [
    {
      ...newProfile("a", "Default"),
      tabs: [
        gmailTab(),
        { id: "c1", app: "calendar", url: WEEK, title: "Week" },
        { id: "d1", app: "docs", url: DOC, title: "Plan", ownWindow: true },
      ],
      selectedTabId: "gmail",
      bookmarks: [
        { id: "w", url: WEEK, title: "Week", app: "calendar" },
        { id: "p", url: DOC, title: "Plan", app: "docs" },
        { id: "s", url: SHEET, title: "Budget", app: "sheets" },
      ],
    },
  ],
  selectedProfileId: "a",
};

/** What choosing the bookmark does with Calendar and Sheets sent to the default browser. */
const pick = async (overlay: Overlay, id: string) => {
  const { openApp, events } = setup(overlay, withBookmarks, undefined, {}, [
    "calendar",
    "sheets",
  ]);

  await openApp.chooseBookmark(id);

  return events;
};

describe(createOpenApp, () => {
  it("opens over the selected profile, and closes only itself", () => {
    const { openApp, events } = setup({ kind: "inbox" });

    openApp.setOpen(false);
    openApp.setOpen(true);

    const opened = openApp.isOpen();

    openApp.setOpen(false);

    expect([opened, openApp.isOpen(), events]).toStrictEqual([
      true,
      false,
      [["open", { kind: "open-app", profileId: "b" }], ["close"]],
    ]);
  });

  it("closes, then opens the chosen app's home as a tab of its profile", async () => {
    const { openApp, events } = setup({ kind: "open-app", profileId: "a" });
    const calendar = APPS.find(({ id }) => id === "calendar");

    await openApp.choose("calendar");

    expect(events).toStrictEqual([
      ["close"],
      ["tab", "a", "calendar", calendar?.home],
    ]);
  });

  it("refuses an app it does not list, and any while it is not open", async () => {
    const listed = setup({ kind: "open-app", profileId: "a" });
    const closed = setup({ kind: "inbox" });

    await listed.openApp.choose("gmail");
    await listed.openApp.choose("nowhere");
    await closed.openApp.choose("calendar");

    expect([listed.events, closed.events]).toStrictEqual([[], []]);
  });

  it("opens as Open in split beside the selected tab, and puts the pick in a new pane, Gmail's own tab as it is", async () => {
    const calendarTab = { id: "c1", app: "calendar", url: "", title: "" };
    const onCalendar: State = {
      ...two,
      profiles: [
        newProfile("a", "Default"),
        {
          ...newProfile("b", "Work"),
          tabs: [gmailTab(), calendarTab],
          selectedTabId: "c1",
        },
      ],
    };
    const { openApp, events } = setup(undefined, onCalendar);
    const drive = APPS.find(({ id }) => id === "drive");

    openApp.openSplit("row");
    await openApp.choose("drive");
    openApp.openSplit("column");
    await openApp.choose("gmail");

    expect(events).toStrictEqual([
      ["open", { kind: "open-app", profileId: "b", split: "row" }],
      ["close"],
      ["tab", "b", "drive", drive?.home, "row"],
      ["open", { kind: "open-app", profileId: "b", split: "column" }],
      ["close"],
      ["split", { profileId: "b", tabId: "gmail" }, "column"],
    ]);
  });

  it("says there is no room instead of opening, or of splitting where the page shrank meanwhile", async () => {
    const narrow = setup(undefined, two, { width: 480, height: 700 });

    narrow.openApp.openSplit("row");
    narrow.openApp.openSplit("column");

    const shrunk = setup(
      { kind: "open-app", profileId: "b", split: "row" },
      two,
      { width: 400, height: 400 }
    );

    await shrunk.openApp.choose("drive");

    expect([narrow.events, shrunk.events]).toStrictEqual([
      [
        ["open", { kind: "toast", message: "no-room" }],
        ["open", { kind: "open-app", profileId: "b", split: "column" }],
      ],
      [["close"], ["open", { kind: "toast", message: "no-room" }]],
    ]);
  });

  it("chooses a bookmark, closing: the tab at its page, its own window's, or a new tab of its app", async () => {
    const { openApp, events } = setup(undefined, withBookmarks);

    for (const id of ["w", "p", "s"]) {
      openApp.setOpen(true);
      // oxlint-disable-next-line no-await-in-loop -- one choice at a time
      await openApp.chooseBookmark(id);
    }

    const opened = ["open", { kind: "open-app", profileId: "a" }];

    expect(events).toStrictEqual([
      opened,
      ["close"],
      ["select", "c1"],
      opened,
      ["close"],
      ["own window", "d1"],
      opened,
      ["close"],
      ["tab", "a", "sheets", SHEET],
    ]);
  });

  it("matches a bookmark against the page a tab shows now, not its saved URL, which lags behind it", async () => {
    const { openApp, events } = setup(undefined, withBookmarks, undefined, {
      c1: `${WEEK}#day`,
      d1: SHEET,
    });

    for (const id of ["w", "s"]) {
      openApp.setOpen(true);
      // oxlint-disable-next-line no-await-in-loop -- one choice at a time
      await openApp.chooseBookmark(id);
    }

    const opened = ["open", { kind: "open-app", profileId: "a" }];

    expect(events).toStrictEqual([
      opened,
      ["close"],
      ["tab", "a", "calendar", WEEK],
      opened,
      ["close"],
      ["own window", "d1"],
    ]);
  });

  it("opens a bookmark as Open in split in the new pane as a new tab, though a tab is at its page, or says there is no room", async () => {
    const roomy = setup(
      { kind: "open-app", profileId: "a", split: "row" },
      withBookmarks
    );
    const shrunk = setup(
      { kind: "open-app", profileId: "a", split: "column" },
      withBookmarks,
      { width: 400, height: 400 }
    );

    await roomy.openApp.chooseBookmark("w");
    await shrunk.openApp.chooseBookmark("w");

    expect([roomy.events, shrunk.events]).toStrictEqual([
      [["close"], ["tab", "a", "calendar", WEEK, "row"]],
      [["close"], ["open", { kind: "toast", message: "no-room" }]],
    ]);
  });

  it("sends an app Tabs & Google Apps sends out to the default browser, closing, as New tab or Open in split", async () => {
    const drive = APPS.find(({ id }) => id === "drive");
    const tab = setup(
      { kind: "open-app", profileId: "a" },
      two,
      undefined,
      {},
      ["drive"]
    );
    const split = setup(
      { kind: "open-app", profileId: "b", split: "row" },
      two,
      undefined,
      {},
      ["drive"]
    );

    await tab.openApp.choose("drive");
    await split.openApp.choose("drive");

    expect([tab.events, split.events]).toStrictEqual([
      [["close"], ["browser", drive?.home]],
      [["close"], ["browser", drive?.home]],
    ]);
  });

  it("reads where an app opens for the profile New tab is over, so a profile sending Drive out opens it in the browser and another as a tab", async () => {
    const drive = APPS.find(({ id }) => id === "drive");
    const out = new Map([["b", ["drive"]]]);
    const work = setup(
      { kind: "open-app", profileId: "b" },
      two,
      undefined,
      {},
      out
    );
    const home = setup(
      { kind: "open-app", profileId: "a" },
      two,
      undefined,
      {},
      out
    );
    const workSplit = setup(
      { kind: "open-app", profileId: "b", split: "row" },
      two,
      undefined,
      {},
      out
    );

    await work.openApp.choose("drive");
    await home.openApp.choose("drive");
    await workSplit.openApp.choose("drive");

    expect([work.events, home.events, workSplit.events]).toStrictEqual([
      [["close"], ["browser", drive?.home]],
      [["close"], ["tab", "a", "drive", drive?.home]],
      [["close"], ["browser", drive?.home]],
    ]);
  });

  it("reads where a bookmark opens for the profile it belongs to", async () => {
    const sentOut = setup(
      { kind: "open-app", profileId: "a" },
      withBookmarks,
      undefined,
      {},
      new Map([["a", ["sheets"]]])
    );
    const kept = setup(
      { kind: "open-app", profileId: "a" },
      withBookmarks,
      undefined,
      {},
      new Map([["b", ["sheets"]]])
    );

    await sentOut.openApp.chooseBookmark("s");
    await kept.openApp.chooseBookmark("s");

    expect([sentOut.events, kept.events.at(-1)]).toStrictEqual([
      [["close"], ["browser", SHEET]],
      ["tab", "a", "sheets", SHEET],
    ]);
  });

  it("sends a bookmark of such an app out where it would open a new tab, and still selects its tab where one is at its page", async () => {
    expect([
      await pick({ kind: "open-app", profileId: "a" }, "s"),
      await pick({ kind: "open-app", profileId: "a" }, "w"),
      await pick({ kind: "open-app", profileId: "a", split: "row" }, "w"),
    ]).toStrictEqual([
      [["close"], ["browser", SHEET]],
      [["close"], ["select", "c1"]],
      [["close"], ["browser", WEEK]],
    ]);
  });

  it("sends a sheet's bookmark out with Sheets alone sent out, by the app it was saved as, never as a tab of Docs, whose host it shares", async () => {
    const { openApp, events } = setup(
      { kind: "open-app", profileId: "a", split: "row" },
      withBookmarks,
      undefined,
      {},
      ["sheets"]
    );

    await openApp.chooseBookmark("s");

    expect(events).toStrictEqual([["close"], ["browser", SHEET]]);
  });

  it("sends a bookmark to its app's links tab where no tab is at its page, after the default browser's setting, never as Open in split, nor an app's home", async () => {
    const DAY = "https://calendar.google.com/calendar/u/0/r/day";
    const [profile] = withBookmarks.profiles;
    const marked: State = {
      ...withBookmarks,
      profiles: profile
        ? [
            {
              ...profile,
              tabs: [
                ...profile.tabs,
                { id: "c2", app: "calendar", url: DAY, title: "Day" },
                {
                  id: "s1",
                  app: "sheets",
                  url: SHEET,
                  title: "",
                  opensLinks: true,
                },
              ].map((tab) =>
                "id" in tab && tab.id === "c1"
                  ? { ...tab, opensLinks: true }
                  : tab
              ),
              selectedTabId: "c2",
              bookmarks: [
                ...bookmarks(withBookmarks, "a"),
                {
                  id: "m",
                  url: `${WEEK}?month`,
                  title: "Month",
                  app: "calendar",
                },
                { id: "t", url: `${SHEET}#2`, title: "Two", app: "sheets" },
              ],
            },
          ]
        : [],
    };
    const choose = async (overlay: Overlay, id: string) => {
      const { openApp, events } = setup(overlay, marked, undefined, {}, [
        "sheets",
      ]);

      await openApp.chooseBookmark(id);

      return events.slice(1);
    };
    const newTab: Overlay = { kind: "open-app", profileId: "a" };
    const split: Overlay = { ...newTab, split: "row" };

    expect({
      exact: await choose(newTab, "w"),
      links: await choose(newTab, "m"),
      browser: await choose(newTab, "t"),
      split: await choose(split, "m"),
    }).toStrictEqual({
      exact: [["select", "c1"]],
      links: [["links tab", "c1", `${WEEK}?month`]],
      browser: [["browser", `${SHEET}#2`]],
      split: [["tab", "a", "calendar", `${WEEK}?month`, "row"]],
    });

    const home = APPS.find(({ id }) => id === "calendar")?.home;
    const apps = setup(newTab, marked);
    const splitting = setup(split, marked);

    await apps.openApp.choose("calendar");
    await splitting.openApp.choose("calendar");

    expect([apps.events, splitting.events]).toStrictEqual([
      [["close"], ["tab", "a", "calendar", home]],
      [["close"], ["tab", "a", "calendar", home, "row"]],
    ]);
  });

  it("removes a bookmark it lists, staying open, and refuses either with nothing open or for a bookmark the profile has not", async () => {
    const listed = setup({ kind: "open-app", profileId: "a" }, withBookmarks);
    const closed = setup({ kind: "inbox" }, withBookmarks);

    await listed.openApp.removeBookmark("p");
    await listed.openApp.chooseBookmark("gone");
    await closed.openApp.removeBookmark("w");
    await closed.openApp.chooseBookmark("w");

    expect([
      listed.openApp.isOpen(),
      bookmarks(listed.state(), "a").map(({ id }) => id),
      listed.events,
      bookmarks(closed.state(), "a").map(({ id }) => id),
      closed.events,
    ]).toStrictEqual([true, ["w", "s"], [], ["w", "p", "s"], []]);
  });
});

/** The tab an open made and whether it is in a window of its own. */
const where = (opened: OpenedTab | undefined) =>
  opened && { tabId: opened.tabId, ownWindow: opened.ownWindow ?? false };

describe("opening an app's home as asked", () => {
  const calendar = APPS.find(({ id }) => id === "calendar") as App;

  /**
   * Profile `b`, Calendar in front, its Google app buttons Calendar and
   * Drive, with Gmail and an id this build does not know stored among them;
   * profile `a`'s, Meet.
   */
  const onCalendar: State = {
    ...two,
    profiles: [
      { ...newProfile("a", "Default"), titlebarApps: ["meet"] },
      {
        ...newProfile("b", "Work"),
        tabs: [
          gmailTab(),
          { id: "c1", app: "calendar", url: WEEK, title: "Week" },
          { id: "s1", app: "sheets", url: SHEET, title: "Budget" },
        ],
        selectedTabId: "c1",
        titlebarApps: ["calendar", "gmail", "wave", "drive"],
      },
    ],
  };

  /** Over the real profiles service, which decides where a tab starts. */
  const run = (
    openAppsIn: OpenAppsIn = "tabs",
    inBrowser: readonly string[] = [],
    {
      can = () => true,
      log = silentLog,
      overlay,
    }: {
      can?: (capability: Capability) => boolean;
      log?: Log;
      /** What is open over the page as it starts. */
      overlay?: Overlay;
    } = {}
  ) => {
    let ids = 0;
    let clock = 0;
    let open = overlay;
    const pages: Partial<Record<string, string>> = {};
    const browser: unknown[] = [];
    const profiles = createProfiles({
      initial: onCalendar,
      save: () => Promise.resolve(),
      newId: () => "unused",
      profileName: (n) => `Profile ${n}`,
      clearSession: () => Promise.resolve(),
      removePartitionFolder: () => Promise.resolve("missing"),
      now: () => 0,
      log: silentLog,
      can,
      openAppsIn: () => openAppsIn,
    });
    const openApp = createOpenApp({
      apps: APPS,
      opensInMeru: (app) => !inBrowser.includes(app.id),
      systemBrowser: {
        open: (url, options) => {
          browser.push([url, options]);

          return Promise.resolve();
        },
      },
      state: profiles.get,
      overlays: {
        open: (next) => {
          open = next;
        },
        close: () => {
          open = undefined;
        },
        current: () => open,
      },
      openTab: (profileId, app, url, after, split, how) => {
        ids += 1;

        return profiles.openTab(
          profileId,
          app,
          url,
          `new-${ids}`,
          after,
          split,
          how
        );
      },
      takeLink: () => false,
      splitTab: () => Promise.resolve(),
      selectTab: () => Promise.resolve(),
      showOwnWindow: () => false,
      removeBookmark: () => Promise.resolve(),
      pageUrl: (key) => pages[key.tabId],
      pageSize: () => ({ width: 1000, height: 700 }),
      clock: () => clock,
      log,
    });

    /** Each tab of `b`, whether it is in its own window, and the selected one. */
    const tabs = () => {
      const [, profile] = profiles.get().profiles;

      return [
        profile?.tabs.map((tab) => [
          (tab as Tab).id,
          (tab as Tab).ownWindow ?? false,
        ]),
        profile?.selectedTabId,
      ];
    };

    return {
      openApp,
      browser,
      tabs,
      profiles,
      overlay: () => open,
      /** Moves the clock the double click's guard reads on. */
      advance: (ms: number) => {
        clock += ms;
      },
    };
  };

  it("opens a plain open as New tab does, a new tab after the last, selected, though the profile has a tab of the same app", async () => {
    const { openApp, tabs } = run();

    await openApp.openHome("b", calendar, "foreground");

    expect(tabs()).toStrictEqual([
      [
        ["gmail", false],
        ["c1", false],
        ["s1", false],
        ["new-1", false],
      ],
      "new-1",
    ]);
  });

  it("opens a background open after the last tab, not after the selected one, leaving the selection as it was", async () => {
    const { openApp, tabs, browser } = run();

    await openApp.openHome("b", calendar, "background");

    expect([tabs(), browser]).toStrictEqual([
      [
        [
          ["gmail", false],
          ["c1", false],
          ["s1", false],
          ["new-1", false],
        ],
        "c1",
      ],
      [],
    ]);
  });

  it("starts a window request in a window of its own under Tabs", async () => {
    const { openApp, tabs } = run("tabs");

    await openApp.openHome("b", calendar, "window");

    expect(tabs()).toStrictEqual([
      [
        ["gmail", false],
        ["c1", false],
        ["s1", false],
        ["new-1", true],
      ],
      "c1",
    ]);
  });

  it("opens a background request under New window in a window of its own, as a plain open does there", async () => {
    const { openApp, tabs } = run("windows");

    await openApp.openHome("b", calendar, "background");
    await openApp.openHome("b", calendar, "foreground");

    expect(tabs()).toStrictEqual([
      [
        ["gmail", false],
        ["c1", false],
        ["s1", false],
        ["new-1", true],
        ["new-2", true],
      ],
      "c1",
    ]);
  });

  it("sends an app the profile sends out to the default browser, bringing the browser forward except in the background, opening no tab", async () => {
    const { openApp, tabs, browser } = run("tabs", ["calendar"]);

    await openApp.openHome("b", calendar, "foreground");
    await openApp.openHome("b", calendar, "background");
    await openApp.openHome("b", calendar, "window");

    expect([browser, tabs()]).toStrictEqual([
      [
        [calendar.home, { activate: true }],
        [calendar.home, { activate: false }],
        [calendar.home, { activate: true }],
      ],
      [
        [
          ["gmail", false],
          ["c1", false],
          ["s1", false],
        ],
        "c1",
      ],
    ]);
  });

  it("opens a Google app button's app for the selected profile through the same path, a plain open beside a tab of the same app and selected, a background open unselected, a window request in its own window", async () => {
    const { openApp, tabs, advance } = run();
    const opened = [
      where(await openApp.openListed("calendar", "foreground")),
      where(await openApp.openListed("drive", "background")),
    ];

    // Past the double click's guard on Calendar.
    advance(500);
    opened.push(where(await openApp.openListed("calendar", "window")));

    expect([opened, tabs()]).toStrictEqual([
      [
        { tabId: "new-1", ownWindow: false },
        { tabId: "new-2", ownWindow: false },
        { tabId: "new-3", ownWindow: true },
      ],
      [
        [
          ["gmail", false],
          ["c1", false],
          ["s1", false],
          ["new-1", false],
          ["new-2", false],
          ["new-3", true],
        ],
        "new-1",
      ],
    ]);
  });

  it("opens a Google app button's background request under New window in a window of its own, and sends an app the profile sends out to the browser, left behind, saying where each went", async () => {
    const windows = run("windows");
    const out = run("tabs", ["drive"]);

    const opened = [
      where(await windows.openApp.openListed("calendar", "background")),
      where(await out.openApp.openListed("drive", "background")),
    ];

    expect([opened, windows.tabs(), out.browser, out.tabs()[1]]).toStrictEqual([
      [{ tabId: "new-1", ownWindow: true }, undefined],
      [
        [
          ["gmail", false],
          ["c1", false],
          ["s1", false],
          ["new-1", true],
        ],
        "c1",
      ],
      [[APPS.find(({ id }) => id === "drive")?.home, { activate: false }]],
      "c1",
    ]);
  });

  it("takes a second open of the same app within 500 ms of its last for a double click, opening nothing and logging it, while another app opens", async () => {
    const recorded = recordedLog();
    const { openApp, tabs, advance } = run("tabs", [], { log: recorded.log });
    const opened = [where(await openApp.openListed("calendar", "foreground"))];

    advance(499);
    opened.push(
      where(await openApp.openListed("calendar", "foreground")),
      where(await openApp.openListed("drive", "background"))
    );

    expect([opened, tabs()[0], recorded.lines]).toStrictEqual([
      [
        { tabId: "new-1", ownWindow: false },
        undefined,
        { tabId: "new-2", ownWindow: false },
      ],
      [
        ["gmail", false],
        ["c1", false],
        ["s1", false],
        ["new-1", false],
        ["new-2", false],
      ],
      ["titlebar-app-repeat-ignored app=calendar"],
    ]);
  });

  it("refuses, logging the scrubbed id, an app that is not among the selected profile's Google app buttons now, and any on the free version", async () => {
    const recorded = recordedLog();
    const pro = run("tabs", [], { log: recorded.log });
    const free = run("tabs", [], {
      can: (capability) => capability !== "workspaceApps",
      log: recorded.log,
    });

    const opened = [
      await pro.openApp.openListed("gmail", "foreground"),
      await pro.openApp.openListed("wave", "foreground"),
      await pro.openApp.openListed("meet", "foreground"),
      await pro.openApp.openListed("docs", "background"),
      await free.openApp.openListed("calendar", "foreground"),
    ];

    expect([
      opened,
      pro.tabs()[0],
      free.tabs()[0],
      recorded.lines,
    ]).toStrictEqual([
      [undefined, undefined, undefined, undefined, undefined],
      [
        ["gmail", false],
        ["c1", false],
        ["s1", false],
      ],
      [["gmail", false]],
      [
        "titlebar-app-refused app=gmail",
        "titlebar-app-refused app=wave",
        "titlebar-app-refused app=meet",
        "titlebar-app-refused app=docs",
        "titlebar-app-refused app=calendar",
      ],
    ]);
  });

  it("opens the chosen-apps launcher over the selected profile with its Google app buttons' apps as they are, replacing New tab, and closes it", () => {
    const { openApp, overlay } = run("tabs", [], {
      overlay: { kind: "open-app", profileId: "b" },
    });

    openApp.toggleTitlebarApps();

    const opened = overlay();

    openApp.toggleTitlebarApps();

    expect([opened, overlay()]).toStrictEqual([
      { kind: "titlebar-apps", profileId: "b", apps: ["calendar", "drive"] },
      undefined,
    ]);
  });

  it("keeps the chosen-apps launcher shut with nothing to list, on the free version or for a profile with no Google app buttons", async () => {
    const recorded = recordedLog();
    const free = run("tabs", [], {
      can: (capability) => capability !== "workspaceApps",
      log: recorded.log,
    });
    const empty = run("tabs", [], { log: recorded.log });

    await empty.profiles.select("a");
    await empty.profiles.removeTitlebarApp("a", "meet");
    free.openApp.toggleTitlebarApps();
    empty.openApp.toggleTitlebarApps();

    expect([free.overlay(), empty.overlay(), recorded.lines]).toStrictEqual([
      undefined,
      undefined,
      [
        "titlebar-apps-refused reason=none-shown",
        "titlebar-apps-refused reason=none-shown",
      ],
    ]);
  });

  it("closes the chosen-apps launcher as its row opens, as asked, an app among the Google app buttons now, and opens nothing for one that has left them since it opened", async () => {
    const launcher: Overlay = {
      kind: "titlebar-apps",
      profileId: "b",
      apps: ["calendar", "drive"],
    };
    const chosen = run("tabs", [], { overlay: launcher });
    const left = run("tabs", [], { overlay: launcher });

    const opened = where(
      await chosen.openApp.openListed("drive", "background")
    );

    await left.profiles.removeTitlebarApp("b", "drive");

    const refused = await left.openApp.openListed("drive", "foreground");

    expect([
      opened,
      chosen.overlay(),
      chosen.tabs()[1],
      refused,
      left.overlay(),
      left.tabs()[0],
    ]).toStrictEqual([
      { tabId: "new-1", ownWindow: false },
      undefined,
      "c1",
      undefined,
      undefined,
      [
        ["gmail", false],
        ["c1", false],
        ["s1", false],
      ],
    ]);
  });
});
