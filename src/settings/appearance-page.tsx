import { useLingui } from "@lingui/react/macro";
import { noop } from "es-toolkit";

import type { PageSettings, SettingChange } from "#contract/settings.ts";
import {
  THEMES,
  TITLEBAR_APPS_DISPLAYS,
  TITLEBAR_APPS_PLACEMENTS,
} from "#core/settings.ts";
import type {
  ThemeChoice,
  TitlebarAppsDisplay,
  TitlebarAppsPlacement,
} from "#core/settings.ts";
import {
  WINDOW_CONTROLS_CHOICES,
  windowControlsShown,
} from "#core/window-controls.ts";
import type { WindowControlsChoice } from "#core/window-controls.ts";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#ui/select.tsx";
import { Switch } from "#ui/switch.tsx";

import { useGoogleAppButtonsTitle } from "./google-app-buttons-title.ts";
import { useNeedsPro } from "./pro-badge.tsx";
import { SettingGroup, SettingGroups } from "./setting-group.tsx";
import { Rows, SettingRow } from "./setting-row.tsx";
import { settingsCalls, useSettingsState } from "./sync.ts";

type SwitchKey =
  | "profileTint"
  | "unreadBadges"
  | "titlebarNewTab"
  | "titlebarUnifiedInbox"
  | "titlebarSavedSearches"
  | "titlebarDownloads"
  | "titlebarDoNotDisturb";

type SelectKey =
  | "theme"
  | "linuxWindowControls"
  | "titlebarAppsDisplay"
  | "titlebarAppsPlacement";

/**
 * How Meru looks: its theme, the profile tint, the unread badges, on Linux
 * the window controls, which titlebar buttons show and how the Google app
 * buttons do. App settings alone, so the page has no scopes.
 */
export const AppearancePage = () => {
  const { t } = useLingui();
  const settings = useSettingsState("settings");
  const windowControls = useSettingsState("windowControls");
  const needsPro = useNeedsPro();
  const appButtonsTitle = useGoogleAppButtonsTitle();

  if (!settings) {
    return null;
  }

  const calls = settingsCalls();
  const write = (change: SettingChange) => {
    calls.update(change).catch(noop);
  };

  const switchRow = ({
    key,
    label,
    description,
  }: {
    key: SwitchKey;
    label: string;
    description?: string | undefined;
  }) => (
    <SettingRow
      key={key}
      label={label}
      description={description}
      pro={needsPro.setting(key)}
      disabled={needsPro.setting(key)}
    >
      {(ids) => (
        <Switch
          checked={settings[key]}
          disabled={needsPro.setting(key)}
          aria-labelledby={ids.label}
          aria-describedby={ids.description || undefined}
          onCheckedChange={(on) => {
            write({ key, value: on });
          }}
        />
      )}
    </SettingRow>
  );

  const selectRow = <Key extends SelectKey>({
    key,
    values,
    names,
    label,
    description,
  }: {
    key: Key;
    values: readonly PageSettings[Key][];
    names: Record<PageSettings[Key], string>;
    label: string;
    description: string;
  }) => (
    <SettingRow
      key={key}
      label={label}
      description={description}
      pro={needsPro.setting(key)}
      disabled={needsPro.setting(key)}
    >
      {(ids) => (
        <Select
          items={values.map((value) => ({ value, label: names[value] }))}
          value={settings[key]}
          disabled={needsPro.setting(key)}
          onValueChange={(value) => {
            if (value !== null) {
              write({ key, value } as SettingChange);
            }
          }}
        >
          <SelectTrigger
            aria-labelledby={ids.label}
            aria-describedby={ids.description || undefined}
            className="min-w-28"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {values.map((value) => (
                <SelectItem key={value} value={value}>
                  {names[value]}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )}
    </SettingRow>
  );

  const displays: Record<TitlebarAppsDisplay, string> = {
    auto: t({
      message: "Auto",
      context: "Google app buttons display",
      comment:
        "Option of the Display menu: one to three Google apps show as buttons, more behind one button",
    }),
    collapsed: t({
      message: "Collapsed",
      comment:
        "Option of the Display menu: every chosen Google app is behind one button",
    }),
    expanded: t({
      message: "Expanded",
      comment:
        "Option of the Display menu: every chosen Google app is a button of its own",
    }),
  };

  const placements: Record<TitlebarAppsPlacement, string> = {
    auto: t({
      message: "Auto",
      context: "Google app buttons placement",
      comment:
        "Option of the Placement menu: in the sidebar while it shows, else in the title bar",
    }),
    sidebar: t({
      message: "Sidebar",
      context: "Google app buttons placement",
      comment:
        "Option of the Placement menu: always at the foot of the sidebar, which then stays open",
    }),
    titlebar: t({
      message: "Title bar",
      context: "Google app buttons placement",
      comment: "Option of the Placement menu: always in the title bar",
    }),
  };

  const themes: Record<ThemeChoice, string> = {
    system: t({
      message: "System",
      comment:
        "Choice of the Theme menu in Settings: Meru is light or dark as the system is",
    }),
    light: t({
      message: "Light",
      comment: "Choice of the Theme menu in Settings: Meru is always light",
    }),
    dark: t({
      message: "Dark",
      comment: "Choice of the Theme menu in Settings: Meru is always dark",
    }),
  };

  const controlsChoices: Record<WindowControlsChoice, string> = {
    auto: t({
      message: "Automatic",
      context: "Window controls",
      comment:
        "Option of the Window controls menu in Settings on Linux: the buttons show unless the window manager doesn't use them",
    }),
    show: t({
      message: "Show",
      context: "Window controls",
      comment:
        "Option of the Window controls menu in Settings on Linux: the close, minimize and maximize buttons always show",
    }),
    hide: t({
      message: "Hide",
      context: "Window controls",
      comment:
        "Option of the Window controls menu in Settings on Linux: the close, minimize and maximize buttons never show",
    }),
  };

  // Electron sets a window's controls only as it opens it.
  const controlsRestart = windowControls
    ? windowControlsShown(
        settings.linuxWindowControls,
        windowControls.automatic
      ) !== windowControls.shown
    : false;

  return (
    <SettingGroups>
      <SettingGroup>
        <Rows>
          {[
            selectRow({
              key: "theme",
              values: THEMES,
              names: themes,
              label: t({
                message: "Theme",
                comment:
                  "Label of the menu in Settings choosing whether Meru is light, dark or as the system is",
              }),
              description: t({
                message: "Gmail has its own theme, which you set in Gmail.",
                comment:
                  "Description of the Theme menu in Settings; Meru's theme does not change Gmail's, which is set in Gmail's own settings",
              }),
            }),
            switchRow({
              key: "profileTint",
              label: t({
                message: "Tint with profile color",
                comment:
                  "Label of the switch in Settings that colors the title bar, the sidebar and the cards and menus over the page in tones of the selected profile's color",
              }),
              description: t({
                message:
                  "Colors the title bar, sidebar and menus with the profile's color.",
                comment:
                  "Description of the Tint with profile color switch in Settings",
              }),
            }),
            switchRow({
              key: "unreadBadges",
              label: t({
                message: "Show unread badges",
                comment:
                  "Label of the switch in Settings that shows the number of unread emails on the profile buttons, in the sidebar, in the menu bar or system tray and on the app's icon; off, none of them shows a count",
              }),
              description:
                document.documentElement.dataset.platform === "darwin"
                  ? t({
                      message:
                        "Shows unread counts in the title bar, the sidebar, the menu bar and on the Dock icon.",
                      comment:
                        "Description of the Show unread badges switch in Settings on macOS; the Dock is where macOS shows the app's icon",
                    })
                  : t({
                      message:
                        "Shows unread counts in the title bar, the sidebar, the system tray and on the app icon.",
                      comment:
                        "Description of the Show unread badges switch in Settings on Windows and Linux",
                    }),
            }),
            // Linux alone draws them by the desktop's choice; elsewhere no row.
            ...(windowControls
              ? [
                  selectRow({
                    key: "linuxWindowControls",
                    values: WINDOW_CONTROLS_CHOICES,
                    names: controlsChoices,
                    label: t({
                      message: "Window controls",
                      comment:
                        "Label of the menu in Settings, on Linux only, choosing whether the title bar shows the close, minimize and maximize buttons",
                    }),
                    description: controlsRestart
                      ? t({
                          message:
                            "Show the close, minimize and maximize buttons in the title bar. Automatic hides them on window managers that don't use them, such as i3 and sway. Restart Meru to apply the change.",
                          comment:
                            "Description of the Window controls menu in Settings once it was changed, which applies only when Meru starts again; Automatic quotes its option, i3 and sway are window managers",
                        })
                      : t({
                          message:
                            "Show the close, minimize and maximize buttons in the title bar. Automatic hides them on window managers that don't use them, such as i3 and sway.",
                          comment:
                            "Description of the Window controls menu in Settings; Automatic quotes its option, i3 and sway are window managers",
                        }),
                  }),
                ]
              : []),
          ]}
        </Rows>
      </SettingGroup>
      <SettingGroup
        title={t({
          message: "Title bar buttons",
          comment:
            "Heading of the group of Settings with a switch for each button at the right of the title bar",
        })}
      >
        <Rows>
          {[
            switchRow({
              key: "titlebarNewTab",
              label: t({
                message: "New tab",
                comment:
                  "Label of the switch in Settings that shows the New tab button in the title bar; New tab is the button's name",
              }),
              description: t({
                message: "Shows only when the sidebar is hidden.",
                comment:
                  "Description of the New tab switch in Settings; the button is in the title bar only while the sidebar is hidden",
              }),
            }),
            switchRow({
              key: "titlebarUnifiedInbox",
              label: t({
                message: "Unified inbox",
                comment:
                  "Label of the switch in Settings that shows the Unified inbox button in the title bar; Unified inbox is the feature's name",
              }),
              description: t({
                message: "Shows only when you have two or more profiles.",
                comment:
                  "Description of the Unified inbox switch in Settings; the button is in the title bar only with two or more profiles",
              }),
            }),
            switchRow({
              key: "titlebarSavedSearches",
              label: t({
                message: "Saved searches",
                comment:
                  "Label of the switch in Settings that shows the Saved searches button in the title bar; Saved searches is the button's name",
              }),
              description: t({
                message: "Shows only when Gmail is open.",
                comment:
                  "Description of the Saved searches switch in Settings; the button is in the title bar only while Gmail is the tab in front",
              }),
            }),
            switchRow({
              key: "titlebarDownloads",
              label: t({
                message: "Downloads",
                comment:
                  "Label of the switch in Settings that shows the Downloads button in the title bar",
              }),
            }),
            switchRow({
              key: "titlebarDoNotDisturb",
              label: t({
                message: "Do Not Disturb",
                comment:
                  "Label of the switch in Settings that shows the Do Not Disturb button, a moon, in the title bar; Do Not Disturb is the feature's name",
              }),
              description: t({
                message:
                  "When hidden, it still shows while Do Not Disturb is on.",
                comment:
                  "Description of the Do Not Disturb switch in Settings; turned off, the moon button still shows in the title bar while Do Not Disturb is on",
              }),
            }),
          ]}
        </Rows>
      </SettingGroup>
      <SettingGroup title={appButtonsTitle}>
        <Rows>
          {[
            selectRow({
              key: "titlebarAppsDisplay",
              values: TITLEBAR_APPS_DISPLAYS,
              names: displays,
              label: t({
                message: "Display",
                comment:
                  "Label of the menu on Settings' Appearance page choosing whether the profile's Google app buttons show one by one or behind one button",
              }),
              description: t({
                message:
                  "Auto shows up to three Google apps as their own buttons and puts more behind one button.",
                comment:
                  "Description of the Display menu on Settings' Appearance page; Auto quotes its option",
              }),
            }),
            selectRow({
              key: "titlebarAppsPlacement",
              values: TITLEBAR_APPS_PLACEMENTS,
              names: placements,
              label: t({
                message: "Placement",
                comment:
                  "Label of the menu on Settings' Appearance page choosing whether the Google app buttons sit in the title bar or at the foot of the sidebar",
              }),
              description: t({
                message:
                  "Auto puts the buttons in the sidebar while it shows and in the title bar while it's hidden. Sidebar keeps the sidebar open even with one tab.",
                comment:
                  "Description of the Placement menu on Settings' Appearance page; Auto and Sidebar quote its options",
              }),
            }),
          ]}
        </Rows>
      </SettingGroup>
    </SettingGroups>
  );
};
