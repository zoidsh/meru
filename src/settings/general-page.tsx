import { useLingui } from "@lingui/react/macro";
import { noop } from "es-toolkit";

import { GENERAL_OVERRIDABLE_KEYS } from "#contract/settings.ts";
import type { SettingChange } from "#contract/settings.ts";
import { DOWNLOAD_NOTIFICATION_CLICKS } from "#core/settings.ts";
import type { DownloadNotificationClick } from "#core/settings.ts";
import { Button } from "#ui/button.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#ui/select.tsx";
import { Switch } from "#ui/switch.tsx";

import { emailLinksRow } from "./email-links-row.ts";
import { LanguageGroup } from "./language-group.tsx";
import { usePageScope } from "./page-scope.tsx";
import { useNeedsPro } from "./pro-badge.tsx";
import { SettingGroup, SettingGroups } from "./setting-group.tsx";
import { Rows, SettingRow } from "./setting-row.tsx";
import { settingsCalls, useSettingsState } from "./sync.ts";

type SwitchKey =
  | "openInBackground"
  | "swipeNavigation"
  | "downloadsSaveAs"
  | "downloadsShowInFolder"
  | "downloadsNotification";

const platform = () => document.documentElement.dataset.platform;

/**
 * Meru's language and spelling, how it starts, whether email links open in
 * it, on macOS whether two fingers swipe between pages, and where downloads
 * go. Only the downloads folder may be a profile's
 * own, so a profile's scope shows that row alone; the spelling languages,
 * the login item, the mail handler and the folder are main's to set, through
 * calls of their own.
 */
export const GeneralPage = () => {
  const { t } = useLingui();
  const settings = useSettingsState("settings");
  const general = useSettingsState("general");
  const profiles = useSettingsState("profiles");
  const needsPro = useNeedsPro();
  const { profile, rowScope, page } = usePageScope(
    profiles,
    GENERAL_OVERRIDABLE_KEYS
  );

  if (!settings || !general || !profiles) {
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
    <SettingRow key={key} label={label} description={description}>
      {(ids) => (
        <Switch
          checked={settings[key]}
          aria-labelledby={ids.label}
          aria-describedby={ids.description || undefined}
          onCheckedChange={(on) => {
            write({ key, value: on });
          }}
        />
      )}
    </SettingRow>
  );

  const { openAtLogin } = general;
  const downloadsFolder =
    (profile && general.profileDownloadsFolders[profile.id]) ??
    general.downloadsFolder;
  const folderLabel = t({
    message: "Save downloads to",
    comment:
      "Label of the row in Settings showing the folder downloads are saved to, with a button to change it",
  });
  const fileManager = {
    darwin: t({
      message: "Show files in Finder when done",
      comment:
        "Label of the switch in Settings on macOS that shows each finished download in Finder; Finder is macOS's own name",
    }),
    win32: t({
      message: "Show files in File Explorer when done",
      comment:
        "Label of the switch in Settings on Windows that shows each finished download in File Explorer; File Explorer is Windows's own name",
    }),
  }[platform() ?? ""];

  const showInFileManager = {
    darwin: t({
      message: "Show in Finder",
      comment:
        "Choice in Settings of what a finished download's notification does when clicked: show the file in Finder, macOS's own name",
    }),
    win32: t({
      message: "Show in File Explorer",
      comment:
        "Choice in Settings of what a finished download's notification does when clicked: show the file in File Explorer, Windows's own name",
    }),
  }[platform() ?? ""];
  const clickLabels: Record<DownloadNotificationClick, string> = {
    showInFolder:
      showInFileManager ??
      t({
        message: "Show in folder",
        comment:
          "Choice in Settings on Linux of what a finished download's notification does when clicked: show the file in the desktop's file manager",
      }),
    openFile: t({
      message: "Open the file",
      comment:
        "Choice in Settings of what a finished download's notification does when clicked: open the file in its default app",
    }),
  };
  const notificationOff = !settings.downloadsNotification;
  const clickRow = (
    <SettingRow
      key="downloadsNotificationClick"
      label={t({
        message: "When the notification is clicked",
        comment:
          "Label of the menu in Settings, under Notify when a download finishes, choosing what a click on that notification or its button does",
      })}
      disabled={notificationOff}
    >
      {(ids) => (
        <Select
          items={DOWNLOAD_NOTIFICATION_CLICKS.map((each) => ({
            value: each,
            label: clickLabels[each],
          }))}
          value={settings.downloadsNotificationClick}
          disabled={notificationOff}
          onValueChange={(chosen) => {
            if (chosen !== null) {
              write({ key: "downloadsNotificationClick", value: chosen });
            }
          }}
        >
          <SelectTrigger
            aria-labelledby={ids.label}
            aria-describedby={ids.description || undefined}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {DOWNLOAD_NOTIFICATION_CLICKS.map((each) => (
                <SelectItem key={each} value={each}>
                  {clickLabels[each]}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )}
    </SettingRow>
  );

  const folderRow = (
    <SettingRow
      key="downloadsFolder"
      label={folderLabel}
      description={<span className="break-all">{downloadsFolder.path}</span>}
      notice={
        downloadsFolder.available
          ? undefined
          : t({
              message:
                "This folder isn't available. Downloads go to Downloads until it's back.",
              comment:
                "Description of the Save downloads to row in Settings while the chosen folder is missing or cannot be written; Downloads is the system's Downloads folder",
            })
      }
      scope={rowScope(
        "downloadsFolder",
        folderLabel,
        () => general.downloadsFolder.path
      )}
    >
      {(ids) => (
        <Button
          variant="outline"
          size="sm"
          aria-label={t({
            message: "Change where downloads are saved",
            comment:
              "Accessible name of the Change… button in Settings that opens the system's folder picker for where downloads are saved",
          })}
          aria-describedby={ids.description || undefined}
          onClick={() => {
            calls
              .chooseDownloadsFolder({ profileId: profile?.id ?? null })
              .catch(noop);
          }}
        >
          {t({
            message: "Change…",
            comment:
              "Button in Settings beside the downloads folder that opens the system's folder picker",
          })}
        </Button>
      )}
    </SettingRow>
  );
  const emailLinks = emailLinksRow({
    platform: platform(),
    ...general.emailLinks,
    needsPro: needsPro.capability("incomingLinks"),
  });
  const emailLinksDescription = {
    asks: t({
      message: "If you have more than one profile, Meru asks which one to use.",
      comment:
        "Description of the Open email links in Meru switch in Settings on macOS and Linux",
    }),
    "choose-in-windows": t({
      message: "To open email links in Meru, choose it in Windows Settings.",
      comment:
        "Description of the Default mail app row in Settings on Windows while Meru is not the app Windows opens email links with",
    }),
    "meru-opens": t({
      message: "Meru opens email links.",
      comment:
        "Description of the Default mail app row in Settings on Windows once Meru is the app Windows opens email links with",
    }),
    "meru-opens-change-in-system": t({
      message:
        "Meru opens email links. To change this, choose another app in your system settings.",
      comment:
        "Description of the Open email links in Meru switch in Settings on Linux once it is on, which Meru cannot turn off itself",
    }),
    development: t({
      message: "This development build can't open email links.",
      comment:
        "Description of the email links row in Settings in a build that is not an installed release, where the row is disabled",
    }),
  }[emailLinks.description];
  const emailLinksRowElement =
    emailLinks.control === "button" ? (
      <SettingRow
        key="emailLinks"
        label={t({
          message: "Default mail app",
          comment:
            "Label of the row in Settings on Windows about the app Windows opens email links with, with a button to Windows Settings",
        })}
        description={emailLinksDescription}
        pro={needsPro.capability("incomingLinks")}
        disabled={emailLinks.disabled}
      >
        {(ids) => (
          <Button
            variant="outline"
            size="sm"
            disabled={emailLinks.disabled}
            aria-describedby={ids.description || undefined}
            onClick={() => {
              calls.openDefaultApps({}).catch(noop);
            }}
          >
            {t({
              message: "Open Windows Settings",
              comment:
                "Button in Settings on Windows that opens Windows Settings at Default apps, where Meru is chosen to open email links",
            })}
          </Button>
        )}
      </SettingRow>
    ) : (
      <SettingRow
        key="emailLinks"
        label={t({
          message: "Open email links in Meru",
          comment:
            "Label of the switch in Settings on macOS and Linux that makes Meru the app the system opens email links with",
        })}
        description={emailLinksDescription}
        pro={needsPro.capability("incomingLinks")}
        disabled={emailLinks.disabled}
      >
        {(ids) => (
          <Switch
            checked={emailLinks.checked}
            disabled={emailLinks.disabled}
            aria-labelledby={ids.label}
            aria-describedby={ids.description || undefined}
            onCheckedChange={(on) => {
              calls.setEmailLinks({ on }).catch(noop);
            }}
          />
        )}
      </SettingRow>
    );
  const downloadsTitle = t({
    message: "Downloads",
    comment:
      "Heading of the group of Settings about where downloads are saved and what happens when one finishes",
  });

  if (profile) {
    return page(
      <SettingGroups>
        <SettingGroup title={downloadsTitle}>
          <Rows>{[folderRow]}</Rows>
        </SettingGroup>
      </SettingGroups>
    );
  }

  return page(
    <SettingGroups>
      <LanguageGroup
        language={settings.language}
        spellcheckLanguages={settings.spellcheckLanguages}
        general={general}
        write={write}
        setSpellcheckLanguage={(code, on) => {
          calls.setSpellcheckLanguage({ code, on }).catch(noop);
        }}
      />
      <SettingGroup
        title={t({
          message: "Startup",
          comment:
            "Heading of the group of Settings about how Meru starts: at login, and without showing its window",
        })}
      >
        <Rows>
          {[
            ...(openAtLogin
              ? [
                  <SettingRow
                    key="openAtLogin"
                    label={t({
                      message: "Open at login",
                      comment:
                        "Label of the switch in Settings that has the system open Meru when the person logs in to the computer",
                    })}
                    description={
                      openAtLogin.real
                        ? undefined
                        : t({
                            message:
                              "This development build never opens at login.",
                            comment:
                              "Description of the Open at login switch in Settings in a build that is not an installed release, where the switch changes nothing in the system",
                          })
                    }
                  >
                    {(ids) => (
                      <Switch
                        checked={openAtLogin.on}
                        aria-labelledby={ids.label}
                        aria-describedby={ids.description || undefined}
                        onCheckedChange={(on) => {
                          calls.setOpenAtLogin({ on }).catch(noop);
                        }}
                      />
                    )}
                  </SettingRow>,
                ]
              : []),
            switchRow({
              key: "openInBackground",
              label: t({
                message: "Open in the background",
                comment:
                  "Label of the switch in Settings that starts Meru without showing its window",
              }),
              description: t({
                message: "Starts Meru without showing its window.",
                comment:
                  "Description of the Open in the background switch in Settings",
              }),
            }),
          ]}
        </Rows>
      </SettingGroup>
      <SettingGroup
        title={t({
          message: "Email links",
          comment:
            "Heading of the group of Settings about whether email links clicked anywhere on the computer open in Meru",
        })}
      >
        <Rows>{[emailLinksRowElement]}</Rows>
      </SettingGroup>
      {platform() === "darwin" && (
        <SettingGroup
          title={t({
            message: "Navigation",
            comment:
              "Heading of the group of Settings on macOS about going back and forward between pages",
          })}
        >
          <Rows>
            {[
              switchRow({
                key: "swipeNavigation",
                label: t({
                  message: "Swipe between pages",
                  comment:
                    "Label of the switch in Settings on macOS that lets a two-finger swipe on a trackpad go back or forward",
                }),
                description: t({
                  message:
                    "Swipe left or right with two fingers on a trackpad to go back or forward. Swipe between pages must also be on in System Settings.",
                  comment:
                    "Description of the Swipe between pages switch in Settings on macOS. The second Swipe between pages names the macOS setting under System Settings, Trackpad, More Gestures, in Apple's wording, and System Settings is macOS's own name",
                }),
              }),
            ]}
          </Rows>
        </SettingGroup>
      )}
      <SettingGroup title={downloadsTitle}>
        <Rows>
          {[
            folderRow,
            switchRow({
              key: "downloadsSaveAs",
              label: t({
                message: "Ask where to save each file",
                comment:
                  "Label of the switch in Settings that has each download open the system's save dialog",
              }),
            }),
            switchRow({
              key: "downloadsShowInFolder",
              label:
                fileManager ??
                t({
                  message: "Show files in the file manager when done",
                  comment:
                    "Label of the switch in Settings on Linux that shows each finished download in the desktop's file manager",
                }),
            }),
            switchRow({
              key: "downloadsNotification",
              label: t({
                message: "Notify when a download finishes",
                comment:
                  "Label of the switch in Settings that shows a system notification when a download finishes or fails",
              }),
            }),
            clickRow,
          ]}
        </Rows>
      </SettingGroup>
    </SettingGroups>
  );
};
