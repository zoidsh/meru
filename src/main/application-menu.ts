import { t } from "@lingui/core/macro";
import type { MenuItemConstructorOptions } from "electron";
import { isEqual } from "es-toolkit";

import { matchesAccelerator } from "#core/accelerator.ts";
import type { KeyInput } from "#core/accelerator.ts";
import { withAccessKeys } from "#core/access-keys.ts";
import {
  BUILT_IN_SHORTCUTS,
  ZOOM_IN_KEYS,
  builtInAccelerator,
} from "#core/built-in-shortcuts.ts";
import type {
  BuiltInShortcutId,
  RoleShortcutId,
} from "#core/built-in-shortcuts.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import {
  PINNED_SHORTCUT_COUNT,
  selectPinnedCommandId,
} from "#core/pinned-tabs.ts";
import type { Platform } from "#core/platform.ts";
import { selectProfileCommandId } from "#core/profile-shortcuts.ts";
import {
  enabledProfiles,
  isPinned,
  knownTabs,
  selectedProfile,
} from "#core/state.ts";
import { menuText } from "#core/tray.ts";
import type { ZoomChange } from "#core/zoom.ts";
import type { ContextMenuItem } from "#platform/context-menu.ts";

import {
  isCommandAvailable,
  needsPro,
  savedSearchCommands,
} from "./commands.ts";
import type { Command, CommandActions, CommandContext } from "./commands.ts";
import { doNotDisturbItems } from "./do-not-disturb.ts";
import { proMenuItem } from "./menu-labels.ts";
import { profileDisplayName } from "./profile-copy.ts";

export interface MenuTemplateInput {
  platform: Platform;
  appName: string;
  commands: readonly Command[];
  context: CommandContext;
  /** Runs a command when its item is clicked or its shortcut pressed. */
  run: (command: Command) => void;
  /** The app's language, which times are written in. */
  locale: string;
  /**
   * Actual Size, Zoom In and Zoom Out, of what has the keys or of the web
   * contents `from` names, which heard them.
   */
  zoom: (change: ZoomChange, from?: number) => void;
  /** Ends the View menu; given by a development build alone. */
  developerTools?: MenuItemConstructorOptions;
}

const separator: MenuItemConstructorOptions = { type: "separator" };

/** The item's accelerator from the built-in table; none where its role gives the key. */
const builtIn = (id: BuiltInShortcutId, platform: Platform) => {
  const accelerator = builtInAccelerator(id, platform);

  return accelerator === undefined ? {} : { accelerator };
};

/** The label of the item a built-in key belongs to, which the Shortcuts page shows too. */
export const builtInLabel = (
  id: BuiltInShortcutId,
  appName: string,
  platform: Platform
) => {
  switch (id) {
    case "resetZoom": {
      return t({
        message: "Actual Size",
        comment:
          "Menu item in the View menu that sets the page's zoom back to 100%",
      });
    }
    case "zoomIn": {
      return t({
        message: "Zoom In",
        comment: "Menu item in the View menu that makes the page larger",
      });
    }
    case "zoomOut": {
      return t({
        message: "Zoom Out",
        comment: "Menu item in the View menu that makes the page smaller",
      });
    }
    case "fullScreen": {
      return t({
        message: "Toggle Full Screen",
        comment:
          "Menu item in the View menu that makes the window fill the screen, or stop filling it",
      });
    }
    case "minimize": {
      return t({
        message: "Minimize",
        comment: "Menu item in the Window menu",
      });
    }
    case "close": {
      return platform === "darwin"
        ? t({
            message: "Close Window",
            comment: "Menu item in the macOS Window menu",
          })
        : t({
            message: "Close",
            comment: "Menu item in the Window menu that closes the window",
          });
    }
    case "quit": {
      return t({
        message: `Quit ${appName}`,
        comment:
          "Menu item that quits the app; {appName} is the app's name, such as Meru",
      });
    }
    default: {
      return "";
    }
  }
};

/**
 * The commands whose keys a window a page opened, or Meru's compose window,
 * runs besides zoom: Reopen Closed Tab, which brings a tab back to the main
 * window and is harmless from any window.
 */
const WINDOW_COMMANDS: ReadonlySet<string> = new Set(["tab.reopen"]);

/** The numeric keypad's plus and minus, which zoom and are listed nowhere. */
const KEYPAD_ZOOM = [
  ["CommandOrControl+numadd", "in"],
  ["CommandOrControl+numsub", "out"],
] as const satisfies (readonly [string, ZoomChange])[];

/**
 * The zoom items' keys as a view hears them, the table's with Zoom In's `=`
 * for its Plus, and the keypad's.
 */
const zoomKeys = (platform: Platform): (readonly [string, ZoomChange])[] => {
  const key = (id: BuiltInShortcutId) =>
    BUILT_IN_SHORTCUTS.find((entry) => entry.id === id)?.shortcut[platform];
  const keys: (readonly [string | undefined, ZoomChange])[] = [
    [key("resetZoom"), "reset"],
    ...ZOOM_IN_KEYS.map((accelerator): [string, ZoomChange] => [
      accelerator,
      "in",
    ]),
    [key("zoomOut"), "out"],
    ...KEYPAD_ZOOM,
  ];

  return keys.flatMap(([accelerator, change]) =>
    accelerator === undefined ? [] : [[accelerator, change] as const]
  );
};

/** The app menu's items that are the system's own. */
const appRoles = (appName: string, platform: Platform) => {
  const quit: MenuItemConstructorOptions = {
    label: builtInLabel("quit", appName, platform),
    role: "quit",
    ...builtIn("quit", platform),
  };

  return {
    about: {
      label: t({
        message: `About ${appName}`,
        comment:
          "Menu item in the macOS app menu that shows the app's version; {appName} is the app's name",
      }),
      role: "about",
    } satisfies MenuItemConstructorOptions,
    services: {
      label: t({
        message: "Services",
        comment:
          "The macOS app menu's submenu of system services, named as macOS names it",
      }),
      role: "services",
    } satisfies MenuItemConstructorOptions,
    hide: [
      { label: roleLabel("hide", appName), role: "hide" },
      { label: roleLabel("hideOthers", appName), role: "hideOthers" },
      {
        label: t({
          message: "Show All",
          comment:
            "Menu item in the macOS app menu that shows every hidden app again",
        }),
        role: "unhide",
      },
    ] satisfies MenuItemConstructorOptions[],
    quit,
  };
};

const editLabel = () =>
  t({ message: "Edit", comment: "Name of the Edit menu" });

/** The label of an item whose key is a role's, which a refused shortcut names. */
export const roleLabel = (id: RoleShortcutId, appName: string) => {
  switch (id) {
    case "undo": {
      return t({ message: "Undo", comment: "Menu item in the Edit menu" });
    }
    case "redo": {
      return t({ message: "Redo", comment: "Menu item in the Edit menu" });
    }
    case "cut": {
      return t({ message: "Cut", comment: "Menu item in the Edit menu" });
    }
    case "copy": {
      return t({ message: "Copy", comment: "Menu item in the Edit menu" });
    }
    case "paste": {
      return t({ message: "Paste", comment: "Menu item in the Edit menu" });
    }
    case "pasteAndMatchStyle": {
      return t({
        message: "Paste and Match Style",
        comment:
          "Menu item in the Edit menu that pastes text without its formatting",
      });
    }
    case "selectAll": {
      return t({
        message: "Select All",
        comment: "Menu item in the Edit menu",
      });
    }
    case "hide": {
      return t({
        message: `Hide ${appName}`,
        comment:
          "Menu item in the macOS app menu that hides the app; {appName} is the app's name",
      });
    }
    case "hideOthers": {
      return t({
        message: "Hide Others",
        comment: "Menu item in the macOS app menu that hides every other app",
      });
    }
    default: {
      return id satisfies never;
    }
  }
};

/**
 * macOS's Speech submenu, which reads aloud the selection of whatever has
 * focus. The roles exist on macOS alone.
 */
const speechMenu = (): MenuItemConstructorOptions => ({
  label: t({
    message: "Speech",
    comment:
      "Submenu of the Edit menu on macOS that reads the selected text aloud, named as macOS names it",
  }),
  submenu: [
    {
      label: t({
        message: "Start Speaking",
        comment:
          "Item of the Edit menu's Speech submenu on macOS that reads the selected text aloud",
      }),
      role: "startSpeaking",
    },
    {
      label: t({
        message: "Stop Speaking",
        comment:
          "Item of the Edit menu's Speech submenu on macOS that stops reading aloud",
      }),
      role: "stopSpeaking",
    },
  ],
});

/** The Edit menu's items that are the system's roles, which keep text editing working. */
const editRoles = (appName: string): MenuItemConstructorOptions[] => [
  { label: roleLabel("undo", appName), role: "undo", id: "edit.undo" },
  { label: roleLabel("redo", appName), role: "redo", id: "edit.redo" },
  separator,
  { label: roleLabel("cut", appName), role: "cut", id: "edit.cut" },
  { label: roleLabel("copy", appName), role: "copy", id: "edit.copy" },
  { label: roleLabel("paste", appName), role: "paste", id: "edit.paste" },
  {
    label: roleLabel("pasteAndMatchStyle", appName),
    role: "pasteAndMatchStyle",
    id: "edit.pasteAndMatchStyle",
  },
  {
    label: t({
      message: "Delete",
      comment: "Menu item in the Edit menu that deletes the selected text",
    }),
    role: "delete",
    id: "edit.delete",
  },
  {
    label: roleLabel("selectAll", appName),
    role: "selectAll",
    id: "edit.selectAll",
  },
];

const windowLabel = () =>
  t({ message: "Window", comment: "Name of the Window menu" });

/** The Window menu's items for the window itself. */
const windowRoles = (appName: string, platform: Platform) => {
  const isMacOS = platform === "darwin";
  const minimize: MenuItemConstructorOptions = {
    label: builtInLabel("minimize", appName, platform),
    role: "minimize",
    ...builtIn("minimize", platform),
  };

  return {
    minimize,
    zoom: {
      label: t({
        message: "Zoom",
        comment:
          "Menu item in the macOS Window menu that toggles the window between its size and filling the screen",
      }),
      role: "zoom",
    } satisfies MenuItemConstructorOptions,
    // Elsewhere not the role, whose Ctrl+W would close the window, and so
    // quit Meru, from a page where people press it to close a tab or a
    // draft; Alt+F4 still closes it.
    close: (isMacOS
      ? {
          label: builtInLabel("close", appName, platform),
          role: "close",
          id: "window.close",
          ...builtIn("close", platform),
        }
      : {
          label: builtInLabel("close", appName, platform),
          id: "window.close",
          ...builtIn("close", platform),
          click: (_item, window) => {
            window?.close();
          },
        }) satisfies MenuItemConstructorOptions,
    front: {
      label: t({
        message: "Bring All to Front",
        comment: "Menu item in the macOS Window menu",
      }),
      role: "front",
    } satisfies MenuItemConstructorOptions,
  };
};

/**
 * The menu while the launch waits for a choice after the trial: the app's
 * and the window's own items, and editing for the license key's field.
 */
export const buildLaunchMenuTemplate = ({
  platform,
  appName,
}: {
  platform: Platform;
  appName: string;
}): MenuItemConstructorOptions[] => {
  const isMacOS = platform === "darwin";
  const roles = appRoles(appName, platform);
  const windowItems = windowRoles(appName, platform);

  return [
    {
      label: appName,
      submenu: isMacOS
        ? [
            roles.about,
            separator,
            roles.services,
            separator,
            ...roles.hide,
            separator,
            roles.quit,
          ]
        : [roles.quit],
    },
    { label: editLabel(), submenu: editRoles(appName) },
    {
      label: windowLabel(),
      ...(isMacOS ? { role: "windowMenu" as const } : {}),
      submenu: isMacOS
        ? [
            windowItems.minimize,
            windowItems.zoom,
            windowItems.close,
            separator,
            windowItems.front,
          ]
        : [windowItems.minimize, windowItems.close],
    },
  ];
};

/**
 * Meru's application menu: its own items from the registry, which a platform
 * without a command simply leaves out, and the standard roles, which keep
 * undo, copy, paste and select all working inside a page.
 */
export const buildMenuTemplate = ({
  platform,
  appName,
  commands,
  context,
  run,
  locale,
  zoom,
  developerTools,
}: MenuTemplateInput): MenuItemConstructorOptions[] => {
  const isMacOS = platform === "darwin";

  const commandItem = (
    command: Command,
    type?: "checkbox",
    asText = false
  ): MenuItemConstructorOptions => {
    const title = command.label?.(context) ?? command.title();
    const label = asText ? menuText(title, platform) : title;

    return {
      id: command.id,
      ...(needsPro(command, context) ? proMenuItem(label) : { label }),
      ...(command.shortcut?.[platform] && {
        accelerator: command.shortcut[platform],
      }),
      enabled: isCommandAvailable(command, context),
      ...(type && {
        type,
        checked: command.isChecked?.(context) ?? false,
      }),
      click: () => {
        run(command);
      },
    };
  };

  const item = (
    id: string,
    type?: "checkbox"
  ): MenuItemConstructorOptions[] => {
    const command = commands.find((candidate) => candidate.id === id);

    if (!command) {
      return [];
    }

    return [commandItem(command, type)];
  };

  const doNotDisturbLabel = t({
    message: "Do Not Disturb",
    comment:
      "Submenu of the app menu with how long to hold new mail notifications for, or to stop",
  });
  const doNotDisturb: MenuItemConstructorOptions = {
    ...(context.can("notificationGates")
      ? { label: doNotDisturbLabel }
      : { ...proMenuItem(doNotDisturbLabel), enabled: false }),
    submenu: doNotDisturbItems(commands, context, locale, run),
  };

  const roles = appRoles(appName, platform);
  const appMenu: MenuItemConstructorOptions = {
    label: appName,
    submenu: isMacOS
      ? [
          roles.about,
          ...item("app.checkForUpdates"),
          separator,
          ...item("app.settings"),
          separator,
          doNotDisturb,
          separator,
          roles.services,
          separator,
          ...roles.hide,
          separator,
          roles.quit,
        ]
      : [
          ...item("app.settings"),
          // No About here to stand beside.
          ...item("app.checkForUpdates"),
          separator,
          doNotDisturb,
          separator,
          roles.quit,
        ],
  };

  const editMenu: MenuItemConstructorOptions = {
    label: editLabel(),
    submenu: [
      ...editRoles(appName),
      separator,
      ...item("tab.find"),
      ...item("tab.findNext"),
      ...item("tab.findPrevious"),
      ...(isMacOS ? [speechMenu()] : []),
    ],
  };

  const viewMenu: MenuItemConstructorOptions = {
    label: t({ message: "View", comment: "Name of the View menu" }),
    submenu: [
      ...item("sidebar.toggle", "checkbox"),
      ...item("inbox.toggle", "checkbox"),
      ...item("downloads.toggle", "checkbox"),
      separator,
      ...item("tab.back"),
      ...item("tab.forward"),
      ...item("tab.reload"),
      ...item("tab.stop"),
      separator,
      // Not the zoom roles, which zoom whatever has focus, the find bar's
      // view among them; the roles' own keys.
      {
        label: builtInLabel("resetZoom", appName, platform),
        id: "view.resetZoom",
        ...builtIn("resetZoom", platform),
        enabled: context.zoomable,
        click: () => {
          zoom("reset");
        },
      },
      {
        label: builtInLabel("zoomIn", appName, platform),
        id: "view.zoomIn",
        ...builtIn("zoomIn", platform),
        enabled: context.zoomable,
        click: () => {
          zoom("in");
        },
      },
      {
        label: builtInLabel("zoomOut", appName, platform),
        id: "view.zoomOut",
        ...builtIn("zoomOut", platform),
        enabled: context.zoomable,
        click: () => {
          zoom("out");
        },
      },
      // The keypad's keys, for the main window's shell, whose keys reach
      // main only as the menu's.
      ...KEYPAD_ZOOM.map(
        ([accelerator, change]): MenuItemConstructorOptions => ({
          // oxlint-disable-next-line lingui/no-unlocalized-strings -- a hidden item's label is never shown
          label: `Zoom ${change === "in" ? "In" : "Out"} (keypad)`,
          id: `view.zoom${change === "in" ? "In" : "Out"}Keypad`,
          accelerator,
          visible: false,
          ...(platform === "darwin" && { acceleratorWorksWhenHidden: true }),
          enabled: context.zoomable,
          click: () => {
            zoom(change);
          },
        })
      ),
      separator,
      {
        label: builtInLabel("fullScreen", appName, platform),
        role: "togglefullscreen",
        ...builtIn("fullScreen", platform),
      },
      ...(developerTools ? [separator, developerTools] : []),
    ],
  };

  const searches = savedSearchCommands(context.state);
  const mailName = t({
    message: "Mail",
    comment:
      "Name of the menu of commands on the selected profile's Gmail: compose, saved searches and Gmail's settings",
  });

  const mailMenu: MenuItemConstructorOptions = {
    label: mailName,
    submenu: [
      ...item("gmail.compose"),
      separator,
      {
        label: t({
          message: "Saved Searches",
          comment:
            "Submenu of the Mail menu listing the selected profile's saved Gmail searches, each of which runs its search",
        }),
        submenu: [
          ...item("savedSearches.toggle"),
          separator,
          ...(searches.length > 0
            ? searches.map(({ open }) => commandItem(open, undefined, true))
            : [
                {
                  label: t({
                    message: "No Saved Searches",
                    comment:
                      "Item of the Saved Searches menu, not clickable, while the selected profile has none",
                  }),
                  enabled: false,
                },
              ]),
          separator,
          ...item("savedSearch.save"),
          {
            label: t({
              message: "Remove Saved Search",
              comment:
                "Submenu of the Saved Searches menu listing each saved search, to remove the one chosen",
            }),
            enabled: searches.length > 0,
            submenu: searches.map(({ remove }) =>
              commandItem(remove, undefined, true)
            ),
          },
        ],
      },
      separator,
      ...item("gmail.settings"),
    ],
  };

  // Each pinned tab with a shortcut, by its app's name, as the profiles are;
  // a list of tabs, so none while the run has one tab alone.
  const pinnedCount = context.can("workspaceApps")
    ? Math.min(
        knownTabs(selectedProfile(context.state)).filter(isPinned).length,
        PINNED_SHORTCUT_COUNT
      )
    : 0;
  const pinnedItems = Array.from({ length: pinnedCount }, (_, index) =>
    item(selectPinnedCommandId(index + 1))
  ).flat();

  const tabsMenu: MenuItemConstructorOptions = {
    label: t({
      message: "Tabs",
      comment: "Name of the menu of commands on the selected profile's tabs",
    }),
    submenu: [
      ...item("app.open"),
      separator,
      ...item("tab.bookmark"),
      separator,
      ...item("tab.next"),
      ...item("tab.previous"),
      separator,
      ...(pinnedItems.length > 0 ? [...pinnedItems, separator] : []),
      ...item("tab.sleep"),
      separator,
      ...item("tab.splitRight"),
      ...item("tab.splitDown"),
      ...item("tab.maximize"),
      ...item("tab.separate"),
      separator,
      ...item("tab.moveToNewWindow"),
      ...item("tab.moveToMainWindow"),
      separator,
      ...item("tab.pin"),
      ...item("tab.openAtLaunch", "checkbox"),
      separator,
      ...item("tab.close"),
      ...item("tab.reopen"),
    ],
  };

  // Each profile with a shortcut, by the name the title bar shows.
  const profileSelectItems = enabledProfiles(context.state).flatMap(
    (profile, index) =>
      item(selectProfileCommandId(index + 1)).map((each) => ({
        ...each,
        label: menuText(profileDisplayName(profile), platform),
      }))
  );

  const profileItems = [
    ...profileSelectItems,
    separator,
    ...item("profile.next"),
    ...item("profile.previous"),
    separator,
    ...item("profile.sleep"),
  ];

  const windowItems = windowRoles(appName, platform);
  const windowMenu: MenuItemConstructorOptions = {
    label: windowLabel(),
    ...(isMacOS ? { role: "windowMenu" as const } : {}),
    submenu: isMacOS
      ? [
          windowItems.minimize,
          windowItems.zoom,
          windowItems.close,
          separator,
          ...profileItems,
          separator,
          windowItems.front,
        ]
      : [windowItems.minimize, windowItems.close, separator, ...profileItems],
  };

  // On macOS the role gives the menu its search field.
  const helpMenu: MenuItemConstructorOptions = {
    label: t({ message: "Help", comment: "Name of the Help menu" }),
    ...(isMacOS ? { role: "help" as const } : {}),
    submenu: [
      ...item("help.website"),
      ...item("help.gmailShortcuts"),
      separator,
      ...item("help.askQuestion"),
      ...item("help.requestFeature"),
      ...item("help.reportIssue"),
    ],
  };

  return [
    appMenu,
    editMenu,
    viewMenu,
    mailMenu,
    tabsMenu,
    windowMenu,
    helpMenu,
  ];
};

export interface ApplicationMenuDeps {
  platform: Platform;
  zoom: MenuTemplateInput["zoom"];
  developerTools?: MenuItemConstructorOptions;
  appName: string;
  /** The registry with this run's keys, read afresh each time. */
  commands: () => readonly Command[];
  context: () => CommandContext;
  actions: CommandActions;
  locale: () => string;
  setMenu: (template: MenuItemConstructorOptions[]) => void;
  log: Log;
}

/**
 * Sets the application menu and sets it again whenever what a command
 * offers, whether it is available or checked, has changed since.
 */
export const createApplicationMenu = ({
  platform,
  zoom,
  developerTools,
  appName,
  commands,
  context,
  actions,
  locale,
  setMenu,
  log,
}: ApplicationMenuDeps) => {
  let shown: unknown;

  // With Do Not Disturb's end, which its menu says, the saved searches it
  // lists, and whether there is a page to zoom.
  const offered = (current: CommandContext) => [
    locale(),
    current.zoomable,
    current.doNotDisturb?.until,
    enabledProfiles(current.state).map((profile) => profile.name),
    savedSearchCommands(current.state).map(({ open }) => [
      open.id,
      open.title(),
    ]),
    ...commands().map((command) => [
      command.id,
      command.label?.(current),
      command.shortcut?.[platform],
      isCommandAvailable(command, current),
      command.isChecked?.(current),
    ]),
  ];

  /**
   * A command fails into the log. A choice's menu is set again after it
   * either way, since Electron checks a clicked checkbox item itself.
   */
  const run = async (command: Command) => {
    try {
      await command.run(context(), actions);
    } catch (error) {
      log("command-failed", {
        command: scrub.token(command.id),
        error: scrub.error(error),
      });
    }

    // oxlint-disable-next-line no-use-before-define -- run and build call each other
    build(command.isChecked !== undefined);
  };

  const build = (force: boolean) => {
    const current = context();
    const next = offered(current);

    if (!force && isEqual(next, shown)) {
      return;
    }

    shown = next;
    setMenu(
      withAccessKeys(
        buildMenuTemplate({
          platform,
          appName,
          commands: commands(),
          context: current,
          run: (command) => {
            run(command);
          },
          locale: locale(),
          zoom,
          ...(developerTools && { developerTools }),
        }),
        platform
      )
    );
  };

  build(true);

  /**
   * Runs the available command `allowed` takes whose shortcut the key is,
   * or zooms what the web contents `from` shows. Says whether it was one; a
   * held key repeating a command that runs once is one, run no further.
   */
  const handleKey = (
    input: KeyInput,
    from: number | undefined,
    allowed: (command: Command) => boolean
  ) => {
    const current = context();
    const matched = commands().filter((candidate) => {
      const shortcut = candidate.shortcut?.[platform];

      return (
        allowed(candidate) &&
        shortcut !== undefined &&
        matchesAccelerator(shortcut, input, platform === "darwin")
      );
    });
    const command = matched.find((candidate) =>
      isCommandAvailable(candidate, current)
    );

    if (command && !(input.isAutoRepeat && command.once)) {
      run(command);
    }

    const [refused] = matched;

    // A key that runs nothing leaves no other trace of why.
    if (!command && refused && !input.isAutoRepeat) {
      log("command-key-unavailable", {
        command: scrub.token(refused.id),
        settingsFocused: current.settingsFocused,
        ownWindow: current.ownWindow !== undefined,
        needsPro: needsPro(refused, current),
      });
    }

    const zoomed =
      command === undefined
        ? zoomKeys(platform).find(([accelerator]) =>
            matchesAccelerator(accelerator, input, platform === "darwin")
          )
        : undefined;

    if (zoomed) {
      zoom(zoomed[1], from);
    }

    return command !== undefined || zoomed !== undefined;
  };

  return {
    /**
     * Runs the command with `id`, a saved search's among them, as its menu
     * item would; one the run's Meru Pro refuses is refused into the log, as
     * its item is disabled.
     */
    runCommand: (id: string) => {
      const command: Command | undefined =
        commands().find((candidate) => candidate.id === id) ??
        savedSearchCommands(context().state).find(({ open }) => open.id === id)
          ?.open;

      if (command && needsPro(command, context())) {
        log("command-refused", {
          command: scrub.token(id),
          reason: "needs-pro",
        });
      } else if (command) {
        void run(command);
      }
    },
    /** The command with `id` as a menu outside this one offers it now. */
    offered: (id: string) => {
      const command = commands().find((candidate) => candidate.id === id);

      if (!command) {
        return;
      }

      const current = context();

      return {
        title: command.title(),
        checked: command.isChecked?.(current) ?? false,
        available: isCommandAvailable(command, current),
        needsPro: needsPro(command, current),
      };
    },
    /** The Do Not Disturb menu as the application menu has it now. */
    doNotDisturbItems: () =>
      doNotDisturbItems(commands(), context(), locale(), (command) => {
        void run(command);
      }),
    /**
     * The sidebar's empty-space menu: Reopen Closed Tab alone, labelled,
     * keyed and enabled as the Tabs menu has it now.
     */
    sidebarItems: (): ContextMenuItem[] => {
      const command = commands().find(({ id }) => id === "tab.reopen");

      if (!command) {
        return [];
      }

      const current = context();
      const title = command.title();
      const accelerator = command.shortcut?.[platform];

      return [
        {
          label: needsPro(command, current)
            ? (proMenuItem(title).label ?? title)
            : title,
          enabled: isCommandAvailable(command, current),
          ...(accelerator !== undefined && { accelerator }),
          click: () => {
            void run(command);
          },
        },
      ];
    },
    /** Sets the menu again if what it offers has changed. */
    refresh: () => {
      build(false);
    },
    /**
     * Runs the command or zoom a key in a page is, since the menu hears only
     * what reaches it, which focus inside a page's view does not promise.
     */
    handleKey: (input: KeyInput, from?: number) =>
      handleKey(input, from, () => true),
    /**
     * As `handleKey`, for a window a page opened or Meru's compose window:
     * only the zoom keys and the commands of `WINDOW_COMMANDS`, since every
     * other command acts on the main window behind it.
     */
    handleWindowKey: (input: KeyInput, from: number) =>
      handleKey(input, from, ({ id }) => WINDOW_COMMANDS.has(id)),
  };
};
