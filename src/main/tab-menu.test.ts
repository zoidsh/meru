import { describe, expect, it } from "vitest";

import { APPS } from "#core/apps.ts";
import type { MenuPoint } from "#core/context-menu.ts";
import { recordInto, silentLog } from "#core/log.fake.ts";
import type { OpenAppsIn, SleepIdleTabs } from "#core/settings.ts";
import { createInitialSettings } from "#core/settings.ts";
import { gmailTab, newProfile } from "#core/state.ts";
import type { State } from "#core/state.ts";
import type { TabKey } from "#core/tabs.ts";
import type { PopupItem } from "#platform/context-menu.ts";

import { COMMANDS } from "./commands.ts";
import { createKeymap } from "./keymap.ts";
import { createSettingsStore } from "./settings.ts";
import { createTabMenu } from "./tab-menu.ts";

const initial: State = {
  version: 1,
  profiles: [
    {
      ...newProfile("p", "Default"),
      tabs: [
        gmailTab(),
        {
          id: "c",
          app: "calendar",
          url: "https://calendar.google.com/r/week",
          title: "Week",
        },
        { id: "x", app: "drive", url: "about:blank", title: "Blank" },
        {
          id: "w",
          app: "docs",
          url: "https://docs.google.com/document/d/1",
          title: "Notes",
          ownWindow: true,
        },
      ],
      selectedTabId: "gmail",
    },
  ],
  selectedProfileId: "p",
};

const key = (each: TabKey) => `${each.profileId}/${each.tabId}`;

const at = (tabId: string) => ({ profileId: "p", tabId, x: 20, y: 80 });

interface Popup {
  window: string;
  items: readonly PopupItem[];
  at: MenuPoint | undefined;
}

/** A window that records each menu popped up in it. */
const menuWindow = (name: string, popups: Popup[]) => ({
  getContentAreaSize: () => ({ width: 800, height: 600 }),
  showContextMenu: (items: readonly PopupItem[], point?: MenuPoint) => {
    popups.push({ window: name, items, at: point });
  },
});

const CHECKS = { true: " [x]", false: " [ ]", undefined: "" } as const;

/**
 * The labels of a popup, "—" a line, "(off)" a disabled item, "[x]" a
 * checked one, "≡" the application menu's menus.
 */
const labels = (popup: Popup | undefined) =>
  popup?.items.map((item) =>
    "type" in item
      ? { separator: "—", applicationMenu: "≡" }[item.type]
      : `${item.label}${item.enabled ? "" : " (off)"}${CHECKS[`${item.checked}`]}${item.accelerator ? ` ${item.accelerator}` : ""}`
  );

/** The menus over fakes that record what each item reaches, in order. */
const setup = ({
  state = initial,
  bookmarked = false,
  pages = {} as Partial<Record<string, string>>,
  sleepIdleTabs = "unpinned" as SleepIdleTabs,
  showWindows = true,
  openAppsIn = "tabs" as OpenAppsIn,
  moreOptionsHoldsApplicationMenu = false,
} = {}) => {
  const done: unknown[] = [];
  const popups: Popup[] = [];
  const recorded =
    (name: string) =>
    (...args: unknown[]) => {
      done.push([name, ...args]);

      return Promise.resolve(true);
    };
  let current = state;

  const menu = createTabMenu({
    state: () => current,
    apps: APPS,
    window: menuWindow("main", popups),
    ownWindow: (each) =>
      each.tabId === "w" ? menuWindow("own", popups) : undefined,
    moreOptionsHoldsApplicationMenu,
    accelerator: createKeymap({
      platform: "linux",
      appName: "Meru",
      commands: COMMANDS,
      settings: createSettingsStore({
        initial: createInitialSettings(),
        save: () => Promise.resolve(),
        platform: "linux",
        log: silentLog,
        can: () => true,
      }),
    }).accelerator,
    bookmarks: {
      bookmarked: (each) => (each.tabId === "gmail" ? undefined : bookmarked),
      toggle: async (each, announce) => {
        await recorded("bookmark")(key(each), announce);
      },
    },
    profiles: {
      setPinned: (each, pinned) => recorded("pinned")(key(each), pinned),
      setOpenAtLaunch: (each, on) => recorded("openAtLaunch")(key(each), on),
      setOpensLinks: (each, on) => recorded("opensLinks")(key(each), on),
      setSleepWhenIdle: (each, on) => recorded("sleepWhenIdle")(key(each), on),
      closeTab: (each) => recorded("close")(key(each)),
      closeOtherTabs: (each, shows) =>
        recorded("closeOthers")(key(each), shows),
      closeTabsBelow: (each, shows) => recorded("closeBelow")(key(each), shows),
      separateTab: (each) => recorded("separate")(key(each)),
      maximizePane: (each, on) => recorded("maximize")(key(each), on),
    },
    moveToOwnWindow: (each) => recorded("moveToOwnWindow")(key(each)),
    moveToMainWindow: (each) => recorded("moveToMainWindow")(key(each)),
    isLoaded: (each) => each.tabId !== "x",
    sleepIdleTabs: () => sleepIdleTabs,
    showWindows: () => showWindows,
    openAppsIn: (profileId) => (profileId === "p" ? openAppsIn : "tabs"),
    pageUrl: (each) => pages[each.tabId],
    reload: (each) => recorded("reload")(key(each)),
    sleep: (each) => {
      done.push(["sleep", key(each)]);
    },
    wake: (each) => recorded("wake")(key(each)),
    openSplit: (direction) => {
      done.push(["openSplit", direction]);
    },
    openHome: (profileId, app) => recorded("openHome")(profileId, app.id),
    openTab: (profileId, app, url, after) =>
      recorded("openTab")(profileId, app.id, url, after),
    clipboard: {
      writeText: async (text) => {
        await recorded("clipboard")(text);
      },
    },
    systemBrowser: {
      open: async (url) => {
        await recorded("browser")(url);
      },
    },
    log: recordInto(done, { profiles: () => current.profiles }, "log "),
  });

  /** Clicks the item labelled so in the last popup, and gives what it reached. */
  const click = async (label: string) => {
    const item = popups
      .at(-1)
      ?.items.find(
        (candidate) => !("type" in candidate) && candidate.label === label
      );

    done.length = 0;

    if (item && !("type" in item)) {
      await item.click?.();
    }

    return [...done];
  };

  /** Opens the tab's menu, chooses the item and gives what it reached. */
  const choose = (tabId: string, label: string) => {
    menu.open(at(tabId));

    return click(label);
  };

  const setState = (next: State) => {
    current = next;
  };

  return { menu, done, popups, click, choose, setState };
};

/** The tabs, Calendar's marked `mark`. */
const marked = (mark: boolean): State => ({
  ...initial,
  profiles: initial.profiles.map((profile) => ({
    ...profile,
    tabs: profile.tabs.map((entry) =>
      "id" in entry && entry.id === "c"
        ? { ...entry, sleepWhenIdle: mark }
        : entry
    ),
  })),
});
/** Calendar's Sleep When Idle under `sleepIdleTabs`, and what choosing it writes. */
const sleepWhenIdleUnder = async (
  sleepIdleTabs: SleepIdleTabs,
  state = initial
) => {
  const { menu, popups, choose } = setup({ sleepIdleTabs, state });

  menu.open(at("c"));

  return [
    labels(popups.at(-1))?.slice(2, 5),
    await choose("c", "Sleep When Idle"),
  ];
};
/** The Sleep group as labels, Sleep When Idle checked or not. */
const sleepGroup = (checked: boolean) => [
  "Sleep",
  `Sleep When Idle ${checked ? "[x]" : "[ ]"}`,
  "—",
];

describe(createTabMenu, () => {
  it("pops up a shown tab's menu in the main window at the point asked for, and refuses any other", () => {
    const { menu, done, popups } = setup();

    menu.open({ ...at("c"), x: 900 });
    menu.open(at("gone"));
    menu.open(at("c"));

    expect(done).toStrictEqual([
      'log tab-menu-refused tab="profile 1 tab 2 calendar" x=900 y=80',
      'log tab-menu-refused tab="profile 1 a closed tab" x=20 y=80',
    ]);
    expect(
      popups.map(({ window, at: point }) => [window, point])
    ).toStrictEqual([["main", { x: 20, y: 80 }]]);
    expect(labels(popups[0])).toStrictEqual([
      "New Calendar Tab",
      "—",
      "Sleep",
      "Sleep When Idle [x]",
      "—",
      "Reload F5",
      "Duplicate",
      "Copy URL",
      "Open in Default Browser",
      "—",
      "Pin",
      "Open Calendar Links Here [ ]",
      "Bookmark Tab Control+Alt+Shift+D",
      "—",
      "Split Right Control+Alt+Shift+V",
      "Split Down Control+Alt+Shift+-",
      "Maximize Pane (off) Control+Alt+Shift+Enter",
      "Separate from Split (off)",
      "—",
      "Move to New Window CommandOrControl+Shift+N",
      "—",
      "Close Tab CommandOrControl+Shift+W",
      "Close Other Tabs",
      "Close Tabs Below",
    ]);
  });

  it("opens the tab's app's home in its profile from New <app> Tab, for a sleeping tab and one in its own window too, named New <app> Window while the profile opens apps in new windows", async () => {
    const { choose, menu, popups } = setup();
    const windows = setup({ openAppsIn: "windows" });

    windows.menu.open(at("c"));

    expect([
      await choose("c", "New Calendar Tab"),
      await choose("x", "New Drive Tab"),
      await choose("w", "New Docs Tab"),
      labels(windows.popups[0])?.[0],
      await windows.click("New Calendar Window"),
    ]).toStrictEqual([
      [["openHome", "p", "calendar"]],
      [["openHome", "p", "drive"]],
      [["openHome", "p", "docs"]],
      "New Calendar Window",
      [["openHome", "p", "calendar"]],
    ]);

    menu.open(at("gmail"));

    expect(labels(popups.at(-1))?.[0]).toBe("Sleep");
  });

  it("names Gmail's items Unpin and Open at Launch, checked, with no bookmark item", () => {
    const { menu, popups } = setup();

    menu.open(at("gmail"));

    expect(labels(popups[0])?.slice(7, 10)).toStrictEqual([
      "—",
      "Unpin",
      "Open at Launch [x]",
    ]);
    expect(labels(popups[0])).not.toContain("Bookmark Tab");
  });

  it("checks Sleep When Idle while the tab will sleep by itself, under its mark or else the setting, and choosing it writes the opposite as the mark", async () => {
    expect({
      unpinned: await sleepWhenIdleUnder("unpinned"),
      chosen: await sleepWhenIdleUnder("chosen"),
      all: await sleepWhenIdleUnder("all"),
      markedOff: await sleepWhenIdleUnder("all", marked(false)),
      markedOn: await sleepWhenIdleUnder("chosen", marked(true)),
    }).toStrictEqual({
      unpinned: [sleepGroup(true), [["sleepWhenIdle", "p/c", false]]],
      chosen: [sleepGroup(false), [["sleepWhenIdle", "p/c", true]]],
      all: [sleepGroup(true), [["sleepWhenIdle", "p/c", false]]],
      markedOff: [sleepGroup(false), [["sleepWhenIdle", "p/c", true]]],
      markedOn: [sleepGroup(true), [["sleepWhenIdle", "p/c", false]]],
    });
  });

  it("shows Sleep When Idle disabled and unchecked on Gmail's tab, and choosing it there does nothing", async () => {
    const { menu, popups, choose } = setup({ sleepIdleTabs: "all" });

    menu.open(at("gmail"));

    expect([
      labels(popups.at(-1))?.[1],
      await choose("gmail", "Sleep When Idle"),
    ]).toStrictEqual([
      "Sleep When Idle (off) [ ]",
      ["log tab-menu-refused item=sleepWhenIdle"],
    ]);
  });

  it("names Open <app> Links Here by the tab's app, checked while it is the links tab, which choosing it turns the other way, and offers it for a tab in its own window", async () => {
    const { menu, popups, choose, setState } = setup();

    menu.open(at("x"));

    expect(labels(popups.at(-1))).toContain("Open Drive Links Here [ ]");
    await expect(
      choose("c", "Open Calendar Links Here")
    ).resolves.toStrictEqual([["opensLinks", "p/c", true]]);
    await expect(choose("w", "Open Docs Links Here")).resolves.toStrictEqual([
      ["opensLinks", "p/w", true],
    ]);

    setState({
      ...initial,
      profiles: initial.profiles.map((profile) => ({
        ...profile,
        tabs: profile.tabs.map((entry) =>
          "id" in entry && entry.id === "c"
            ? { ...entry, opensLinks: true }
            : entry
        ),
      })),
    });
    menu.open(at("c"));

    expect(labels(popups.at(-1))).toContain("Open Calendar Links Here [x]");
    await expect(
      choose("c", "Open Calendar Links Here")
    ).resolves.toStrictEqual([["opensLinks", "p/c", false]]);
  });

  it("runs each item on the menu's tab, which need not be selected", async () => {
    const { choose } = setup();
    const ran = [];

    for (const label of [
      "Sleep",
      "Reload",
      "Duplicate",
      "Copy URL",
      "Open in Default Browser",
      "Pin",
      "Bookmark Tab",
      "Split Right",
      "Move to New Window",
      "Close Tab",
      "Close Other Tabs",
      "Close Tabs Below",
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one menu at a time
      ran.push(await choose("c", label));
    }

    expect(ran).toStrictEqual([
      [["sleep", "p/c"]],
      [["reload", "p/c"]],
      [["openTab", "p", "calendar", "https://calendar.google.com/r/week", "c"]],
      [["clipboard", "https://calendar.google.com/r/week"]],
      [["browser", "https://calendar.google.com/r/week"]],
      [["pinned", "p/c", true]],
      [["bookmark", "p/c", true]],
      [
        ["wake", "p/c"],
        ["openSplit", "row"],
      ],
      [["moveToOwnWindow", "p/c"]],
      [["close", "p/c"]],
      [["closeOthers", "p/c", true]],
      [["closeBelow", "p/c", true]],
    ]);
  });

  it("offers and closes below by what the sidebar lists, as Show windows in the sidebar is now", async () => {
    const closing = (showWindows: boolean) => {
      const { menu, popups } = setup({ showWindows });

      menu.open(at("x"));

      return labels(popups.at(-1))?.slice(-2);
    };
    const { choose } = setup({ showWindows: false });

    expect([closing(true), closing(false)]).toStrictEqual([
      ["Close Other Tabs", "Close Tabs Below"],
      ["Close Other Tabs", "Close Tabs Below (off)"],
    ]);
    await expect(choose("x", "Close Other Tabs")).resolves.toStrictEqual([
      ["closeOthers", "p/x", false],
    ]);
  });

  it("unpins a pinned tab, switches its Open at Launch, and removes a bookmark", async () => {
    const { choose } = setup({ bookmarked: true });

    expect([
      await choose("gmail", "Unpin"),
      await choose("gmail", "Open at Launch"),
      await choose("c", "Remove Bookmark"),
    ]).toStrictEqual([
      [["pinned", "p/gmail", false]],
      [["openAtLaunch", "p/gmail", false]],
      [["bookmark", "p/c", true]],
    ]);
  });

  it("wakes a tab with no page, and reloads it, waking it too", async () => {
    const { choose } = setup();

    expect([
      await choose("x", "Wake"),
      await choose("x", "Reload"),
    ]).toStrictEqual([[["wake", "p/x"]], [["reload", "p/x"]]]);
  });

  it("refuses an item the menu no longer offers once it is chosen", async () => {
    const { menu, click, setState } = setup();

    menu.open(at("c"));
    setState({
      ...initial,
      profiles: initial.profiles.map((profile) => ({
        ...profile,
        tabs: profile.tabs.filter((each) => !("id" in each) || each.id !== "c"),
      })),
    });

    await expect(click("Close Tab")).resolves.toStrictEqual([
      "log tab-menu-refused item=close",
    ]);
  });

  it("pops up More options in the tab's own window, and moves it back to the main window", async () => {
    const { menu, popups, click } = setup();

    menu.openOwnWindow({ ...at("w"), x: 760, y: 40 });

    expect([popups[0]?.window, popups[0]?.at, labels(popups[0])]).toStrictEqual(
      [
        "own",
        { x: 760, y: 40 },
        [
          "Move to Main Window CommandOrControl+Shift+M",
          "Copy URL",
          "Open in Default Browser",
        ],
      ]
    );
    expect([
      await click("Copy URL"),
      await click("Move to Main Window"),
    ]).toStrictEqual([
      [["clipboard", "https://docs.google.com/document/d/1"]],
      [["moveToMainWindow", "p/w"]],
    ]);
  });

  it("ends More options with the application menu's menus after a line where no menu bar shows them, and leaves a tab's menu in the sidebar as it is", () => {
    const { menu, popups } = setup({ moreOptionsHoldsApplicationMenu: true });

    menu.openOwnWindow({ ...at("w"), x: 760, y: 40 });
    menu.open(at("c"));

    expect([labels(popups[0]), labels(popups[1])?.includes("≡")]).toStrictEqual(
      [
        [
          "Move to Main Window CommandOrControl+Shift+M",
          "Copy URL",
          "Open in Default Browser",
          "—",
          "≡",
        ],
        false,
      ]
    );
  });

  it("copies, duplicates and opens in the browser the page a tab shows now, not its saved URL, which lags behind it", async () => {
    const day = "https://calendar.google.com/r/day";
    const { menu, popups, choose, click } = setup({
      pages: { c: day, w: "about:blank" },
    });

    expect([
      await choose("c", "Duplicate"),
      await choose("c", "Copy URL"),
      await choose("c", "Open in Default Browser"),
    ]).toStrictEqual([
      [["openTab", "p", "calendar", day, "c"]],
      [["clipboard", day]],
      [["browser", day]],
    ]);

    menu.openOwnWindow({ ...at("w"), x: 760, y: 40 });

    expect(labels(popups.at(-1))).toStrictEqual([
      "Move to Main Window CommandOrControl+Shift+M",
      "Copy URL",
      "Open in Default Browser (off)",
    ]);
    await expect(click("Copy URL")).resolves.toStrictEqual([
      ["clipboard", "about:blank"],
    ]);
  });

  it("refuses More options for a tab with no own window open, or a point outside it", () => {
    const { menu, done, popups } = setup();

    menu.openOwnWindow(at("c"));
    menu.openOwnWindow({ ...at("w"), y: 601 });

    expect([popups, done]).toStrictEqual([
      [],
      [
        'log tab-menu-refused tab="profile 1 tab 2 calendar" x=20 y=80',
        'log tab-menu-refused tab="profile 1 tab 4 docs" x=20 y=601',
      ],
    ]);
  });
});
