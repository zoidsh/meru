import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it } from "vitest";

import type { KeyInput } from "#core/accelerator.ts";
import { accessKeyOf, withoutAccessKey } from "#core/access-keys.ts";
import { BUILT_IN_SHORTCUTS } from "#core/built-in-shortcuts.ts";
import type { BuiltInShortcutId } from "#core/built-in-shortcuts.ts";
import { searchHash } from "#core/gmail-hash.ts";
import { recordInto } from "#core/log.fake.ts";
import type { Platform } from "#core/platform.ts";
import { decodeState, gmailTab, newProfile } from "#core/state.ts";
import type { State } from "#core/state.ts";

import {
  buildLaunchMenuTemplate,
  buildMenuTemplate,
  createApplicationMenu,
} from "./application-menu.ts";
import { contextOf, oneProfile } from "./command-context.fake.ts";
import { COMMANDS } from "./commands.ts";
import type { CommandActions, CommandContext } from "./commands.ts";

const template = (platform: Platform, context = contextOf()) =>
  buildMenuTemplate({
    platform,
    appName: "Meru",
    commands: COMMANDS,
    context,
    run: () => false,
    locale: "en",
    zoom: () => false,
  });

const submenu = (menu: MenuItemConstructorOptions) =>
  (menu.submenu ?? []) as MenuItemConstructorOptions[];

/** Each menu's label with what its items do: a role, or a command's id. */
const outline = (menus: MenuItemConstructorOptions[]) =>
  menus.map((menu) => [
    menu.label,
    submenu(menu)
      .filter((item) => item.type !== "separator")
      .map((item) => item.role ?? item.id),
  ]);

/** The Edit menu's items by role or id, a line as `-` and a submenu with its labels and roles. */
const editMenuOf = (platform: Platform) =>
  submenu(template(platform)[1] ?? {}).map((item) => {
    if (item.type === "separator") {
      return "-";
    }

    return item.submenu
      ? [item.label, submenu(item).map(({ label, role }) => [label, role])]
      : (item.role ?? item.id);
  });

const itemOf = (menus: MenuItemConstructorOptions[], id: string) =>
  menus.flatMap(submenu).find((item) => (item.role ?? item.id) === id);

/**
 * Each built-in key's item, by its id or, with none, its role, and the role
 * that gives its key where the table says it is a role's; Close has its id
 * on every platform and is the role on macOS alone.
 */
const BUILT_IN_ITEMS: Record<BuiltInShortcutId, [item: string, role: string]> =
  {
    resetZoom: ["view.resetZoom", ""],
    zoomIn: ["view.zoomIn", ""],
    zoomOut: ["view.zoomOut", ""],
    fullScreen: ["togglefullscreen", "togglefullscreen"],
    minimize: ["minimize", "minimize"],
    close: ["window.close", "close"],
    quit: ["quit", "quit"],
  };

/** The item named by its id, or by its role where it has no id. */
const builtInItem = (menus: MenuItemConstructorOptions[], name: string) =>
  menus.flatMap(submenu).find((item) => (item.id ?? item.role) === name);

const labels = (menus: MenuItemConstructorOptions[]) =>
  menus.map((menu) => menu.label);

/** The app menu's Do Not Disturb submenu, which has no id. */
const submenuOf = (platform: Platform, can: () => boolean) =>
  template(platform, { ...contextOf(), can })
    .flatMap(submenu)
    .find((item) => item.submenu && String(item.label).startsWith("Do"));

/** The last two items of the Tabs menu, the last as it reads. */
const reopen = (platform: Platform, context: Partial<CommandContext>) => {
  const tabs = submenu(
    template(platform, { ...contextOf(), ...context }).find(
      ({ label }) => label === "Tabs"
    ) ?? {}
  );
  const item = tabs.at(-1);

  return [
    tabs.at(-2)?.id,
    item?.id,
    item?.label,
    item?.accelerator,
    item?.enabled,
  ];
};

describe(buildMenuTemplate, () => {
  it.each(["darwin", "win32", "linux"] as const)(
    "on %s disables an item whose Meru Pro is refused and says Pro after its label",
    (platform) => {
      const item = itemOf(
        template(platform, { ...contextOf(), can: () => false }),
        "inbox.toggle"
      );
      const granted = itemOf(template(platform), "inbox.toggle");

      expect([item?.label, item?.enabled, granted?.label]).toStrictEqual([
        "Unified Inbox (Pro)",
        false,
        "Unified Inbox",
      ]);
    }
  );

  it("on the free version keeps every tab, split and bookmark item, disabled and saying Pro, and lists no pinned tab", () => {
    const free = template("darwin", { ...contextOf(), can: () => false });
    const gated = [
      ["sidebar.toggle", "Sidebar (Pro)"],
      ["app.open", "New Tab… (Pro)"],
      ["tab.bookmark", "Bookmark Tab (Pro)"],
      ["tab.next", "Select Next Tab (Pro)"],
      ["tab.previous", "Select Previous Tab (Pro)"],
      ["tab.splitRight", "Split Right (Pro)"],
      ["tab.splitDown", "Split Down (Pro)"],
      ["tab.maximize", "Maximize Pane (Pro)"],
      ["tab.separate", "Separate from Split (Pro)"],
      ["tab.moveToNewWindow", "Move to New Window (Pro)"],
      ["tab.moveToMainWindow", "Move to Main Window (Pro)"],
      ["tab.pin", "Unpin Tab (Pro)"],
      ["tab.openAtLaunch", "Open at Launch (Pro)"],
      ["tab.close", "Close Tab (Pro)"],
    ];

    expect(
      gated.map(([id = ""]) => {
        const item = itemOf(free, id);

        return [id, item?.label, item?.enabled];
      })
    ).toStrictEqual(gated.map(([id, label]) => [id, label, false]));
    expect(itemOf(free, "tab.pinned.1")).toBeUndefined();
    expect(itemOf(template("darwin"), "tab.pinned.1")).toBeDefined();
    expect(itemOf(free, "tab.sleep")?.label).toBe("Sleep Tab");
  });

  it("disables the Do Not Disturb submenu without Meru Pro and says Pro", () => {
    expect(
      (["darwin", "linux"] as const).map((platform) => {
        const item = submenuOf(platform, () => false);

        return [item?.label, item?.enabled];
      })
    ).toStrictEqual([
      ["Do Not Disturb (Pro)", false],
      ["Do Not Disturb (Pro)", false],
    ]);
    expect(submenuOf("darwin", () => true)?.enabled).toBeUndefined();
  });

  it("on macOS keeps the roles' own keys", () => {
    const menus = template("darwin");

    // Command+Q and Command+W.
    expect(
      ["quit", "close"].map((role) => itemOf(menus, role)?.accelerator)
    ).toStrictEqual([undefined, undefined]);
  });

  it("gives the keypad's plus and minus to two hidden items that zoom, working hidden on macOS, enabled as the zoom items are, and leaves the zoom items as they were", () => {
    const zoomed: string[] = [];
    const keypadItems = (platform: Platform, zoomable: boolean) => {
      const menus = buildMenuTemplate({
        platform,
        appName: "Meru",
        commands: COMMANDS,
        context: { ...contextOf(), zoomable },
        run: () => false,
        locale: "en",
        zoom: (change) => zoomed.push(change),
      });
      const view = submenu(menus.find(({ label }) => label === "View") ?? {});
      const keypad = view.filter((item) => item.id?.endsWith("Keypad"));

      for (const item of keypad) {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the click takes no arguments of ours
        (item.click as (() => void) | undefined)?.();
      }

      return {
        zoomItems: view
          .filter(
            (item) => item.id?.startsWith("view.") && item.visible !== false
          )
          .map((item) => [item.id, item.accelerator]),
        keypad: keypad.map((item) => [
          item.accelerator,
          item.visible,
          item.acceleratorWorksWhenHidden,
          item.enabled,
        ]),
      };
    };

    expect([
      keypadItems("darwin", true),
      keypadItems("linux", false).keypad,
      zoomed,
    ]).toStrictEqual([
      {
        zoomItems: [
          ["view.resetZoom", "CommandOrControl+0"],
          ["view.zoomIn", "CommandOrControl+Plus"],
          ["view.zoomOut", "CommandOrControl+-"],
        ],
        keypad: [
          ["CommandOrControl+numadd", false, true, true],
          ["CommandOrControl+numsub", false, true, true],
        ],
      },
      [
        ["CommandOrControl+numadd", false, undefined, false],
        ["CommandOrControl+numsub", false, undefined, false],
      ],
      ["in", "out", "in", "out"],
    ]);
  });

  it("zooms through its own items on the zoom roles' keys, which main points at the page", () => {
    const zoomed: string[] = [];
    const menus = buildMenuTemplate({
      platform: "darwin",
      appName: "Meru",
      commands: COMMANDS,
      context: contextOf(),
      run: () => false,
      locale: "en",
      zoom: (change) => zoomed.push(change),
    });
    const items = ["view.resetZoom", "view.zoomIn", "view.zoomOut"].map((id) =>
      itemOf(menus, id)
    );

    for (const item of items) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the click takes no arguments of ours
      const click = item?.click as (() => void) | undefined;

      click?.();
    }

    expect([
      items.map((item) => [item?.role, item?.accelerator]),
      zoomed,
    ]).toStrictEqual([
      [
        [undefined, "CommandOrControl+0"],
        [undefined, "CommandOrControl+Plus"],
        [undefined, "CommandOrControl+-"],
      ],
      ["reset", "in", "out"],
    ]);
  });

  it.each(["darwin", "win32", "linux"] as const)(
    "on %s carries the built-in table's keys: its accelerator, or none of ours where the table says the key is a role's",
    (platform) => {
      const menus = template(platform);
      const carried = BUILT_IN_SHORTCUTS.map(({ id }) => {
        const item = builtInItem(menus, BUILT_IN_ITEMS[id][0]);

        if (!item) {
          return [id, "missing"];
        }

        return [
          id,
          item.accelerator ?? (item.role ? `role ${item.role}` : "no key"),
        ];
      });

      expect(carried).toStrictEqual(
        BUILT_IN_SHORTCUTS.map(({ id, shortcut, role }) => [
          id,
          role?.[platform]
            ? `role ${BUILT_IN_ITEMS[id][1]}`
            : (shortcut[platform] ?? "no key"),
        ])
      );
    }
  );

  it.each(["win32", "linux"] as const)(
    "on %s has Quit on Ctrl+Q and a Close with no key, so Ctrl+W in a page cannot quit",
    (platform) => {
      const menus = template(platform);
      const close = itemOf(menus, "window.close");

      expect(itemOf(menus, "quit")?.accelerator).toBe("CommandOrControl+Q");
      expect(close).toBeDefined();
      expect([close?.role, close?.accelerator]).toStrictEqual([
        undefined,
        undefined,
      ]);
    }
  );

  it.each(["darwin", "win32", "linux"] as const)(
    "on %s ends with Help: the website and Gmail's shortcuts, then the three emails to support, each with no key, the system's Help role on macOS alone",
    (platform) => {
      const help = template(platform).at(-1) ?? {};

      expect([
        help.label,
        help.role,
        submenu(help).map((item) =>
          item.type === "separator"
            ? "-"
            : [item.id, item.label, item.accelerator, item.enabled]
        ),
      ]).toStrictEqual([
        "Help",
        platform === "darwin" ? "help" : undefined,
        [
          ["help.website", "Meru Website", undefined, true],
          ["help.gmailShortcuts", "Gmail Keyboard Shortcuts", undefined, true],
          "-",
          ["help.askQuestion", "Ask a Question…", undefined, true],
          ["help.requestFeature", "Request a Feature…", undefined, true],
          ["help.reportIssue", "Report an Issue…", undefined, true],
        ],
      ]);
    }
  );

  it("puts Settings in the app menu, after About on macOS and first elsewhere", () => {
    expect(
      (["darwin", "win32"] as const).map((platform) =>
        outline(template(platform))[0]?.[1]?.slice(0, 4)
      )
    ).toStrictEqual([
      ["about", "app.checkForUpdates", "app.settings", undefined],
      ["app.settings", "app.checkForUpdates", undefined, "quit"],
    ]);
  });

  it("puts Check for Updates… in About's group on macOS and after Settings… elsewhere, with no key, disabled where the build cannot update itself", () => {
    const appMenu = (platform: Platform, canUpdate = true) =>
      submenu(template(platform, { ...contextOf(), canUpdate })[0] ?? {})
        .slice(0, 4)
        .map((item) =>
          item.type === "separator"
            ? "-"
            : [item.role ?? item.id, item.accelerator, item.enabled]
        );

    expect([
      appMenu("darwin"),
      appMenu("win32"),
      appMenu("linux"),
    ]).toStrictEqual([
      [
        ["about", undefined, undefined],
        ["app.checkForUpdates", undefined, true],
        "-",
        ["app.settings", "Command+,", true],
      ],
      [
        ["app.settings", "Control+,", true],
        ["app.checkForUpdates", undefined, true],
        "-",
        [undefined, undefined, undefined],
      ],
      [
        ["app.settings", "Control+,", true],
        ["app.checkForUpdates", undefined, true],
        "-",
        [undefined, undefined, undefined],
      ],
    ]);
    expect(
      itemOf(
        template("darwin", { ...contextOf(), canUpdate: false }),
        "app.checkForUpdates"
      )?.enabled
    ).toBeFalsy();
    expect(appMenu("linux", false)[1]).toStrictEqual([
      "app.checkForUpdates",
      undefined,
      false,
    ]);
  });

  it("ends the Edit menu with Find, Find Next and Find Previous, then on macOS alone the Speech submenu with no line before it", () => {
    const editRoles = [
      "undo",
      "redo",
      "-",
      "cut",
      "copy",
      "paste",
      "pasteAndMatchStyle",
      "delete",
      "selectAll",
      "-",
      "tab.find",
      "tab.findNext",
      "tab.findPrevious",
    ];

    expect([
      editMenuOf("darwin"),
      editMenuOf("win32"),
      editMenuOf("linux"),
    ]).toStrictEqual([
      [
        ...editRoles,
        [
          "Speech",
          [
            ["Start Speaking", "startSpeaking"],
            ["Stop Speaking", "stopSpeaking"],
          ],
        ],
      ],
      editRoles,
      editRoles,
    ]);
  });

  it("ends the View menu with the developer tools only when given them", () => {
    const given = buildMenuTemplate({
      platform: "darwin",
      appName: "Meru",
      commands: COMMANDS,
      context: contextOf(),
      run: () => false,
      locale: "en",
      zoom: () => false,
      developerTools: { role: "toggleDevTools" },
    });

    expect(outline(given)[2]?.[1]?.at(-1)).toBe("toggleDevTools");
    expect(outline(template("darwin"))[2]?.[1]).not.toContain("toggleDevTools");
  });

  it("puts the Mail menu between View and Tabs, with no access key, as no other menu has one", () => {
    for (const platform of ["darwin", "win32", "linux"] as const) {
      const menus = template(platform);

      expect(labels(menus).slice(2, 5)).toStrictEqual(["View", "Mail", "Tabs"]);
      expect(
        labels(menus).filter((label) => label?.includes("&"))
      ).toHaveLength(0);
    }

    expect(outline(template("darwin"))[3]?.[1]).toStrictEqual([
      "gmail.compose",
      undefined,
      "gmail.settings",
    ]);
  });

  it("lists each profile with a shortcut by its name in the Window menu, then the profile commands", () => {
    const context: CommandContext = {
      ...contextOf(),
      state: {
        ...oneProfile,
        profiles: [newProfile("a", "Default"), newProfile("b", "Work")],
      },
    };
    const menus = template("darwin", context);
    const windowItems = submenu(menus.at(-2) ?? {}).filter(
      (item) => item.id?.startsWith("profile.") ?? false
    );

    expect(
      windowItems.map(({ id, label, accelerator }) => [id, label, accelerator])
    ).toStrictEqual([
      ["profile.select.1", "Default", "Control+Command+1"],
      ["profile.select.2", "Work", "Control+Command+2"],
      ["profile.next", "Select Next Profile", "Command+Shift+]"],
      ["profile.previous", "Select Previous Profile", "Command+Shift+["],
      ["profile.sleep", "Sleep Profile", undefined],
    ]);
  });

  it("leaves a profile turned off out of the Window menu, the next one taking its place and shortcut", () => {
    const context: CommandContext = {
      ...contextOf(),
      state: {
        ...oneProfile,
        profiles: [
          newProfile("a", "Default"),
          { ...newProfile("b", "Work"), disabled: true },
          newProfile("c", "Club"),
        ],
      },
    };
    const menus = template("darwin", context);
    const selectItems = submenu(menus.at(-2) ?? {}).filter(
      (item) => item.id?.startsWith("profile.select.") ?? false
    );

    expect(
      selectItems.map(({ id, label, accelerator }) => [id, label, accelerator])
    ).toStrictEqual([
      ["profile.select.1", "Default", "Control+Command+1"],
      ["profile.select.2", "Club", "Control+Command+2"],
    ]);
  });

  it("disables Sleep Profile for the last awake profile", () => {
    expect(
      [
        [newProfile("a", "Default")],
        [newProfile("a", "Default"), newProfile("b", "Work")],
        [
          newProfile("a", "Default"),
          { ...newProfile("b", "Work"), asleep: true },
        ],
      ].map(
        (profiles) =>
          submenu(
            template("darwin", {
              ...contextOf(),
              state: { ...oneProfile, profiles },
            }).at(-2) ?? {}
          ).find((item) => item.id === "profile.sleep")?.enabled
      )
    ).toStrictEqual([false, true, false]);
  });

  it("lists each pinned tab with a shortcut by its app in the Tabs menu, between the tab steps and Sleep Tab", () => {
    const context: CommandContext = {
      ...contextOf(),
      state: {
        ...oneProfile,
        profiles: [
          {
            ...newProfile("a", "Default"),
            tabs: [
              gmailTab(),
              { id: "c1", app: "calendar", url: "", title: "Week" },
              {
                id: "d1",
                app: "drive",
                url: "",
                title: "",
                pinned: true,
                openAtLaunch: false,
              },
            ],
          },
        ],
      },
    };
    const tabs = submenu(template("darwin", context)[4] ?? {});

    expect(
      tabs
        .filter((item) => item.type !== "separator")
        .map(({ id, label, accelerator }) => [id, label, accelerator])
    ).toStrictEqual([
      ["app.open", "New Tab…", "CommandOrControl+T"],
      ["tab.bookmark", "Bookmark Tab", "Command+Shift+D"],
      ["tab.next", expect.any(String), expect.any(String)],
      ["tab.previous", expect.any(String), expect.any(String)],
      ["tab.pinned.1", "Gmail", "Control+Alt+1"],
      ["tab.pinned.2", "Drive", "Control+Alt+2"],
      ["tab.sleep", "Sleep Tab", undefined],
      ["tab.splitRight", "Split Right", "Command+Alt+N"],
      ["tab.splitDown", "Split Down", "Command+Alt+Shift+N"],
      ["tab.maximize", "Maximize Pane", "Control+Command+Enter"],
      ["tab.separate", "Separate from Split", undefined],
      ["tab.moveToNewWindow", "Move to New Window", "CommandOrControl+Shift+N"],
      [
        "tab.moveToMainWindow",
        "Move to Main Window",
        "CommandOrControl+Shift+M",
      ],
      ["tab.pin", "Unpin Tab", undefined],
      ["tab.openAtLaunch", "Open at Launch", undefined],
      ["tab.close", expect.any(String), expect.any(String)],
      ["tab.reopen", "Reopen Closed Tab", "Command+Shift+T"],
    ]);
  });

  it("ends the Tabs menu with Reopen Closed Tab right after Close Tab, in its group, keyed per platform and enabled as there is a tab to reopen", () => {
    expect([
      reopen("darwin", { canReopen: true }),
      reopen("win32", { canReopen: false }),
      reopen("linux", { canReopen: true, settingsFocused: true }),
      reopen("linux", { canReopen: true, can: () => false }),
    ]).toStrictEqual([
      ["tab.close", "tab.reopen", "Reopen Closed Tab", "Command+Shift+T", true],
      [
        "tab.close",
        "tab.reopen",
        "Reopen Closed Tab",
        "Control+Shift+T",
        false,
      ],
      [
        "tab.close",
        "tab.reopen",
        "Reopen Closed Tab",
        "Control+Shift+T",
        false,
      ],
      [
        "tab.close",
        "tab.reopen",
        "Reopen Closed Tab (Pro)",
        "Control+Shift+T",
        false,
      ],
    ]);
  });

  it("lists the selected profile's saved searches by name, to run and to remove, with & kept as text", () => {
    const context: CommandContext = {
      ...contextOf(),
      state: {
        ...oneProfile,
        profiles: [
          {
            ...newProfile("a", "Default"),
            savedSearches: [
              { id: "s1", query: "from:a&b" },
              { id: "s2", query: "is:starred", label: "Stars" },
            ],
          },
        ],
      },
    };

    for (const platform of ["darwin", "linux"] as const) {
      const mail = template(platform, context)[3] as MenuItemConstructorOptions;
      const searches = submenu(mail).find(
        (item) => item.label === "Saved Searches"
      ) as MenuItemConstructorOptions;
      const remove = submenu(searches).find(
        (item) => item.label === "Remove Saved Search"
      ) as MenuItemConstructorOptions;
      const name = platform === "darwin" ? "from:a&b" : "from:a&&b";

      expect(
        submenu(searches).map((item) => item.id ?? item.type)
      ).toStrictEqual([
        "savedSearches.toggle",
        "separator",
        "savedSearch.open.s1",
        "savedSearch.open.s2",
        "separator",
        "savedSearch.save",
        undefined,
      ]);
      expect(
        submenu(searches)
          .slice(0, 4)
          .map((item) => item.label)
      ).toStrictEqual(["Show Saved Searches", undefined, name, "Stars"]);
      expect(remove.enabled).toBeTruthy();
      expect(
        submenu(remove).map((item) => [item.id, item.label])
      ).toStrictEqual([
        ["savedSearch.remove.s1", name],
        ["savedSearch.remove.s2", "Stars"],
      ]);
    }
  });

  it("builds at startup from a saved query that is not well formed, which it leaves out", () => {
    const decoded = decodeState(
      JSON.parse(
        String.raw`{"version":1,"selectedProfileId":"a","profiles":[{"id":"a","name":"Default","savedSearches":[{"id":"b","query":"x\ud800"}]}]}`
      )
    );

    if (decoded.kind !== "read") {
      throw new Error("The state did not decode");
    }

    const context = { ...contextOf(), state: decoded.value };
    const searches = submenu(
      template("darwin", context)[3] as MenuItemConstructorOptions
    ).find(
      (item) => item.label === "Saved Searches"
    ) as MenuItemConstructorOptions;

    expect(submenu(searches)[2]?.label).toBe("No Saved Searches");
  });

  it("says there are no saved searches, and offers none to remove, while there are none", () => {
    const mail = template("darwin")[3] as MenuItemConstructorOptions;
    const searches = submenu(mail).find(
      (item) => item.label === "Saved Searches"
    ) as MenuItemConstructorOptions;

    expect(
      submenu(searches).map((item) => [item.label, item.enabled])
    ).toStrictEqual([
      ["Show Saved Searches", true],
      [undefined, undefined],
      ["No Saved Searches", false],
      [undefined, undefined],
      ["Save Current Search", false],
      ["Remove Saved Search", false],
    ]);
  });
});

const withSearches = (savedSearches: unknown[]): State => ({
  ...oneProfile,
  profiles: [{ ...newProfile("a", "Default"), savedSearches }],
});

const viewItem = (menus: MenuItemConstructorOptions[], id: string) =>
  menus.flatMap(submenu).find((item) => item.id === id);

/** Whether Actual Size, Zoom In and Zoom Out are enabled. */
const zoomItems = (menus: MenuItemConstructorOptions[]) =>
  ["view.resetZoom", "view.zoomIn", "view.zoomOut"].map(
    (id) => viewItem(menus, id)?.enabled
  );

const setup = ({
  can = () => true,
  platform = "darwin",
}: { can?: () => boolean; platform?: Platform } = {}) => {
  const set: MenuItemConstructorOptions[][] = [];
  const logs: string[] = [];
  let state = oneProfile;
  let reloads = 0;
  let inboxOpen = false;
  let canReopen = false;
  let zoomable = true;
  const selected: string[] = [];
  const zoomed: string[] = [];
  const navigated: string[] = [];
  const reopened: string[] = [];
  const actions = {
    reopenClosedTab: (profileId: string) => {
      reopened.push(profileId);

      return Promise.resolve();
    },
    navigateGmail: (profileId: string, hash: string) => {
      navigated.push(`${profileId} ${hash}`);

      return Promise.resolve();
    },
    setInboxOpen: (open: boolean) => {
      inboxOpen = open;
    },
    reloadSelectedTab: () => {
      reloads += 1;
    },
    selectTab: ({ tabId }) => {
      selected.push(tabId);

      return Promise.resolve();
    },
  } as Partial<CommandActions> as CommandActions;
  const menu = createApplicationMenu({
    platform,
    appName: "Meru",
    commands: () => COMMANDS,
    context: () => ({
      state,
      ownWindow: undefined,
      settingsFocused: false,
      settingsHistory: undefined,
      doNotDisturb: undefined,
      can,
      canUpdate: true,
      navigation: { canGoBack: false, canGoForward: false, loading: false },
      inboxOpen,
      downloadsOpen: false,
      openAppOpen: false,
      savedSearchesOpen: false,
      sidebarShown: false,
      canReopen,
      gmailReady: true,
      selectedTabAsleep: false,
      findable: false,
      canFindAgain: false,
      bookmarked: undefined,
      zoomable,
      search: undefined,
    }),
    actions,
    locale: () => "en",
    zoom: (change, from) =>
      zoomed.push(from === undefined ? change : `${change} from ${from}`),
    setMenu: (next) => set.push(next),
    log: recordInto(logs),
  });

  return {
    set,
    menu,
    logs,
    inboxOpen: () => inboxOpen,
    reloads: () => reloads,
    selected,
    zoomed,
    navigated,
    reopened,
    setZoomable: (next: boolean) => {
      zoomable = next;
      menu.refresh();
    },
    setCanReopen: (next: boolean) => {
      canReopen = next;
      menu.refresh();
    },
    setState: (next: State) => {
      state = next;
      menu.refresh();
    },
  };
};

/** Each menu's items, by role or id, separators left out. */
const launchOutline = (platform: Platform) =>
  buildLaunchMenuTemplate({ platform, appName: "Meru" }).map((menu) => [
    menu.label,
    (menu.submenu as MenuItemConstructorOptions[])
      .filter((item) => item.type !== "separator")
      .map((item) => item.role ?? item.id),
  ]);

describe(buildLaunchMenuTemplate, () => {
  it("offers only the app's and the window's own items and editing while the launch waits, with nothing that reaches a profile", () => {
    expect(launchOutline("darwin")).toStrictEqual([
      ["Meru", ["about", "services", "hide", "hideOthers", "unhide", "quit"]],
      [
        "Edit",
        [
          "undo",
          "redo",
          "cut",
          "copy",
          "paste",
          "pasteAndMatchStyle",
          "delete",
          "selectAll",
        ],
      ],
      ["Window", ["minimize", "zoom", "close", "front"]],
    ]);
    expect(launchOutline("linux").map(([label]) => label)).toStrictEqual([
      "Meru",
      "Edit",
      "Window",
    ]);
    expect(launchOutline("win32")[2]).toStrictEqual([
      "Window",
      ["minimize", "window.close"],
    ]);
  });
});

/** Each shown item of each level, by its path, with the access key it carries. */
const accessKeys = (
  items: readonly MenuItemConstructorOptions[],
  platform: Platform,
  path = ""
): { path: string; level: string; key: string | undefined }[] =>
  items.flatMap((item) => {
    if (item.type === "separator" || item.visible === false) {
      return [];
    }

    const label = item.label ?? "";
    const itemPath = `${path}/${withoutAccessKey(label, platform)}`;

    return [
      { path: itemPath, level: path, key: accessKeyOf(label, platform) },
      ...(Array.isArray(item.submenu)
        ? accessKeys(item.submenu, platform, itemPath)
        : []),
    ];
  });

describe(createApplicationMenu, () => {
  it.each(["win32", "linux"] as const)(
    "on %s sets a menu whose every shown item has an access key unique within its menu",
    (platform) => {
      const keys = accessKeys(setup({ platform }).set.at(-1) ?? [], platform);
      const levels = Map.groupBy(keys, ({ level }) => level);

      expect(keys.filter(({ key }) => key === undefined)).toStrictEqual([]);
      expect(
        [...levels].filter(
          ([, level]) =>
            new Set(level.map(({ key }) => key)).size < level.length
        )
      ).toStrictEqual([]);
    }
  );

  it("on win32 shows a profile's ampersand in the Window menu as itself and keys the name on a letter, unique in the menu", () => {
    const menu = setup({ platform: "win32" });

    menu.setState({
      ...oneProfile,
      profiles: [newProfile("a", "R&D"), newProfile("b", "Sales & Marketing")],
    });

    const windowMenu = (menu.set.at(-1) ?? []).find(
      (each) => withoutAccessKey(each.label ?? "", "win32") === "Window"
    );
    const items = submenu(windowMenu ?? {}).filter(
      (item) => item.type !== "separator"
    );
    const profiles = items.filter(
      (item) => item.id?.startsWith("profile.select.") ?? false
    );
    const keys = items.map((item) => accessKeyOf(item.label ?? "", "win32"));

    expect(
      profiles.map(({ label = "" }) => [
        withoutAccessKey(label, "win32"),
        accessKeyOf(label, "win32"),
      ])
    ).toStrictEqual([
      ["R&&D", "r"],
      ["Sales && Marketing", "s"],
    ]);
    expect(
      keys.filter((key) => key === undefined || !/\p{L}/u.test(key))
    ).toStrictEqual([]);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("sets a menu with no access key on macOS", () => {
    expect(
      // Read as Windows would, to find any mark main added.
      accessKeys(setup().set.at(-1) ?? [], "win32").filter(
        ({ key }) => key !== undefined
      )
    ).toStrictEqual([]);
  });

  it("runs a command a window asks for by id, but not one the run's Meru Pro refuses", async () => {
    const free = setup({ can: () => false });
    const pro = setup();

    free.menu.runCommand("inbox.toggle");
    pro.menu.runCommand("inbox.toggle");
    await Promise.resolve();

    expect([free.inboxOpen(), free.logs, pro.inboxOpen()]).toStrictEqual([
      false,
      ["command-refused command=inbox.toggle reason=needs-pro"],
      true,
    ]);
  });

  it("runs a saved search of the selected profile by its command's id, as its item does", async () => {
    const app = setup();

    app.setState(withSearches([{ id: "s1", query: "is:unread" }]));
    app.menu.runCommand("savedSearch.open.s1");
    app.menu.runCommand("savedSearch.open.gone");
    await Promise.resolve();

    expect(app.navigated).toStrictEqual([`a ${searchHash("is:unread")}`]);
  });

  it("sets the menu at once, and again only when what it offers changes", () => {
    const app = setup();

    expect(app.set).toHaveLength(1);

    app.menu.refresh();
    expect(app.set).toHaveLength(1);

    app.setState({
      ...oneProfile,
      profiles: [...oneProfile.profiles, newProfile("b", "Profile 2")],
    });

    expect(app.set).toHaveLength(2);
    expect(viewItem(app.set[1] ?? [], "profile.next")?.enabled).toBeTruthy();
  });

  it("disables Actual Size, Zoom In and Zoom Out while there is no page to zoom, set again as that changes", () => {
    const app = setup();

    app.setZoomable(false);
    app.setZoomable(true);

    expect(app.set.map(zoomItems)).toStrictEqual([
      [true, true, true],
      [false, false, false],
      [true, true, true],
    ]);
  });

  it("sets the menu again when the saved searches it lists change", () => {
    const app = setup();

    app.setState(withSearches([{ id: "s1", query: "x" }]));
    app.setState(withSearches([{ id: "s1", query: "x" }]));
    app.setState(withSearches([{ id: "s1", query: "x", label: "Named" }]));
    app.setState(withSearches([]));

    expect(app.set).toHaveLength(4);
  });

  it("sets the menu again when the selected tab is pinned or unpinned, its item labelled as it reads", () => {
    const app = setup();
    const unpinned: State = {
      ...oneProfile,
      profiles: [
        {
          ...newProfile("a", "Default"),
          tabs: [{ ...gmailTab(), pinned: false }],
        },
      ],
    };
    const pin = (index: number) => viewItem(app.set[index] ?? [], "tab.pin");
    const atLaunch = (index: number) =>
      viewItem(app.set[index] ?? [], "tab.openAtLaunch");

    app.setState(unpinned);

    expect([
      pin(0)?.label,
      atLaunch(0)?.type,
      atLaunch(0)?.checked,
      pin(1)?.label,
      atLaunch(1)?.enabled,
      atLaunch(1)?.checked,
    ]).toStrictEqual(["Unpin Tab", "checkbox", true, "Pin Tab", false, false]);
  });

  it("runs a clicked item's command and checks what it chose", async () => {
    const app = setup();

    expect(viewItem(app.set[0] ?? [], "inbox.toggle")?.checked).toBeFalsy();

    viewItem(app.set[0] ?? [], "inbox.toggle")?.click?.(
      ...([] as unknown as Parameters<
        NonNullable<MenuItemConstructorOptions["click"]>
      >)
    );
    await expect
      .poll(() => viewItem(app.set.at(-1) ?? [], "inbox.toggle")?.checked)
      .toBeTruthy();
  });

  it("runs the available command a key in a page is, and leaves every other key to the page", async () => {
    const app = setup();
    const key = (code: string, modifiers: object) =>
      app.menu.handleKey({
        type: "keyDown",
        key: code.replace(/^Key/u, "").toLowerCase(),
        code,
        control: false,
        shift: false,
        alt: false,
        meta: false,
        isAutoRepeat: false,
        ...modifiers,
      });

    expect(key("KeyR", { control: true, shift: true })).toBeTruthy();
    await expect.poll(() => app.reloads()).toBe(1);

    // Cmd+R is Sheets' Fill right, and Cmd+F the page's own Find.
    expect([
      key("KeyR", { meta: true }),
      key("KeyF", { meta: true }),
      key("KeyR", { control: true }),
      key("KeyX", { meta: true }),
    ]).toStrictEqual([false, false, false, false]);
    // There is no other profile to select.
    expect(key("BracketRight", { meta: true, shift: true })).toBeFalsy();
  });

  it("zooms on the zoom keys a view or a window hears, = with or without Shift and the keypad's plus zooming in, what the web contents that heard it shows", () => {
    const app = setup();
    const press = (key: string, code: string, shift = false, from?: number) =>
      app.menu.handleKey(
        {
          type: "keyDown",
          key,
          code,
          control: false,
          shift,
          alt: false,
          meta: true,
          isAutoRepeat: false,
        },
        from
      );

    expect([
      press("=", "Equal", false, 7),
      press("+", "Equal", true, 7),
      press("-", "Minus", false, 8),
      press("0", "Digit0"),
      press("+", "NumpadAdd", false, 9),
      press("-", "NumpadSubtract", false, 9),
    ]).toStrictEqual([true, true, true, true, true, true]);
    expect(app.zoomed).toStrictEqual([
      "in from 7",
      "in from 7",
      "out from 8",
      "reset",
      "in from 9",
      "out from 9",
    ]);
  });

  it("runs a held key's command once where repeating it would step on", () => {
    const app = setup();

    app.setState({
      ...oneProfile,
      profiles: [
        {
          ...newProfile("a", "Default"),
          tabs: [gmailTab(), { id: "c1", app: "calendar", url: "", title: "" }],
        },
      ],
    });

    const nextTab = (isAutoRepeat: boolean) =>
      app.menu.handleKey({
        type: "keyDown",
        key: "Tab",
        code: "Tab",
        control: true,
        shift: false,
        alt: false,
        meta: false,
        isAutoRepeat,
      });

    expect([nextTab(false), nextTab(true), nextTab(true)]).toStrictEqual([
      true,
      true,
      true,
    ]);
    expect(app.selected).toStrictEqual(["c1"]);
  });

  it("reopens one tab of the selected profile for a held Shift+Cmd+T, and none with nothing to reopen, setting the menu again as that changes", async () => {
    const app = setup();
    const press = (isAutoRepeat: boolean) =>
      app.menu.handleKey({
        type: "keyDown",
        key: "t",
        code: "KeyT",
        control: false,
        shift: true,
        alt: false,
        meta: true,
        isAutoRepeat,
      });
    const shown = () => viewItem(app.set.at(-1) ?? [], "tab.reopen")?.enabled;

    const before = [press(false), shown()];

    app.setCanReopen(true);
    const after = [press(false), press(true), press(true), shown()];

    await Promise.resolve();

    expect([before, after, app.reopened]).toStrictEqual([
      [false, false],
      [true, true, true, true],
      ["a"],
    ]);
  });

  it("logs a command's key that runs nothing for the command being unavailable, once for a held key, and nothing for a key it runs", () => {
    const app = setup();
    const press = (isAutoRepeat: boolean) =>
      app.menu.handleKey({
        type: "keyDown",
        key: "t",
        code: "KeyT",
        control: false,
        shift: true,
        alt: false,
        meta: true,
        isAutoRepeat,
      });

    press(false);
    press(true);
    app.setCanReopen(true);
    press(false);

    expect(app.logs).toStrictEqual([
      "command-key-unavailable command=tab.reopen settingsFocused=false ownWindow=false needsPro=false",
    ]);
  });

  it("runs from a window a page opened only the zoom keys and Reopen Closed Tab's, leaving every other command's key to the page", async () => {
    const app = setup();

    app.setCanReopen(true);
    app.setState({
      ...oneProfile,
      profiles: [
        {
          ...newProfile("a", "Default"),
          tabs: [gmailTab(), { id: "c1", app: "calendar", url: "", title: "" }],
        },
      ],
    });

    const press = (
      key: string,
      code: string,
      modifiers: Partial<KeyInput> = {}
    ) =>
      app.menu.handleWindowKey(
        {
          type: "keyDown",
          key,
          code,
          control: false,
          shift: false,
          alt: false,
          meta: true,
          isAutoRepeat: false,
          ...modifiers,
        },
        5
      );

    const handled = [
      press("t", "KeyT", { shift: true }),
      press("=", "Equal"),
      press("+", "NumpadAdd"),
      // Reload, the next tab and Settings, which act on the main window.
      press("r", "KeyR", { control: true, shift: true, meta: false }),
      press("Tab", "Tab", { control: true, meta: false }),
      press(",", "Comma"),
    ];

    await Promise.resolve();

    expect([
      handled,
      app.reopened,
      app.zoomed,
      app.reloads(),
      app.selected,
    ]).toStrictEqual([
      [true, true, true, false, false, false],
      ["a"],
      ["in from 5", "in from 5"],
      0,
      [],
    ]);
  });

  it("gives the sidebar's empty-space menu Reopen Closed Tab alone, as the Tabs menu has it, which runs the command", async () => {
    const app = setup();
    const disabled = app.menu.sidebarItems();

    app.setCanReopen(true);

    const [item] = app.menu.sidebarItems();

    if (!item || "type" in item) {
      throw new Error("No item");
    }

    item.click?.();
    await Promise.resolve();

    expect([
      disabled.map((each) =>
        "type" in each ? each : [each.label, each.enabled]
      ),
      [item.label, item.enabled, item.accelerator],
      app.reopened,
    ]).toStrictEqual([
      [["Reopen Closed Tab", false]],
      ["Reopen Closed Tab", true, "Command+Shift+T"],
      ["a"],
    ]);
  });
});
