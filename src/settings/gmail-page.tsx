import { useLingui } from "@lingui/react/macro";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import type { GMAIL_PAGE_KEYS, SettingChange } from "#contract/settings.ts";
import {
  VERIFICATION_CODE_AFTER_COPY,
  VERIFICATION_CODE_COPY_MODES,
} from "#core/settings.ts";
import type {
  VerificationCodeAfterCopy,
  VerificationCodeCopyMode,
} from "#core/settings.ts";
import { Button } from "#ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#ui/dropdown-menu.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#ui/select.tsx";
import { Switch } from "#ui/switch.tsx";

import { useNeedsPro } from "./pro-badge.tsx";
import { SettingGroup, SettingGroups } from "./setting-group.tsx";
import { Rows, SettingRow } from "./setting-row.tsx";
import { settingsCalls, useSettingsState } from "./sync.ts";

type SwitchKey = Exclude<
  (typeof GMAIL_PAGE_KEYS)[number],
  "verificationCodeCopyMode" | "verificationCodeAfterCopy"
>;

/**
 * Gmail's page, its conversations and verification codes: app settings
 * alone, which no profile overrides, so the page has no scopes.
 */
export const GmailPage = () => {
  const { t } = useLingui();
  const settings = useSettingsState("settings");
  const needsPro = useNeedsPro();

  if (!settings) {
    return null;
  }

  const calls = settingsCalls();
  const write = (change: SettingChange) => {
    void calls.update(change);
  };
  const codesPro = needsPro.capability("verificationCodes");
  // On the free version the rows say Pro, not to turn the switch on.
  const codesOff = !settings.verificationCodes && !codesPro;
  const codesOffReason = t({
    message: "Turn on Find verification codes first.",
    comment:
      "Description of a verification code setting on the Gmail page in Settings while Find verification codes, the switch above it, is off; it says what to do to use the setting",
  });

  /** A row under Find verification codes is disabled while it is off, its value kept. */
  const switchRow = (
    key: SwitchKey,
    label: string,
    description: string | undefined,
    dependent = false
  ) => {
    const off = dependent && codesOff;
    const pro = needsPro.setting(key);
    const disabled = off || pro;

    return (
      <SettingRow
        key={key}
        label={label}
        description={off ? codesOffReason : description}
        disabled={disabled}
        pro={pro}
      >
        {(ids) => (
          <Switch
            checked={settings[key]}
            disabled={disabled}
            aria-labelledby={ids.label}
            aria-describedby={ids.description || undefined}
            onCheckedChange={(checked) => {
              write(checked ? { key, value: true } : { key, value: false });
            }}
          />
        )}
      </SettingRow>
    );
  };

  const copyModes: Record<VerificationCodeCopyMode, string> = {
    notificationClick: t({
      message: "When you click Copy",
      comment:
        "Choice of the Copy code menu in Settings: the code is copied when the Copy button on its notification is clicked",
    }),
    immediately: t({
      message: "As soon as it arrives",
      comment:
        "Choice of the Copy code menu in Settings: the code is copied as soon as the email with it arrives",
    }),
  };

  const afterCopy: Record<VerificationCodeAfterCopy, string> = {
    nothing: t({
      message: "Do nothing",
      comment:
        "Choice of the After copying menu in Settings: the email whose verification code was copied is left as it is",
    }),
    markRead: t({
      message: "Mark as read",
      comment:
        "Choice of the After copying menu in Settings: the email whose verification code was copied is marked read",
    }),
    trash: t({
      message: "Move to Trash",
      comment:
        "Choice of the After copying menu in Settings: the email whose verification code was copied is moved to Trash, Gmail's folder of that name",
    }),
  };

  /** A menu under Find verification codes, disabled while it is off. */
  const choiceRow = <Value extends string>(
    key: string,
    label: string,
    description: string | undefined,
    values: readonly Value[],
    labels: Record<Value, string>,
    value: Value,
    onChange: (value: Value) => void
  ) => {
    const disabled = codesOff || codesPro;

    return (
      <SettingRow
        key={key}
        label={label}
        description={codesOff ? codesOffReason : description}
        disabled={disabled}
        pro={codesPro}
      >
        {(ids) => (
          <Select
            items={values.map((each) => ({ value: each, label: labels[each] }))}
            value={value}
            disabled={disabled}
            onValueChange={(chosen) => {
              if (chosen !== null) {
                onChange(chosen);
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
                {values.map((each) => (
                  <SelectItem key={each} value={each}>
                    {labels[each]}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        )}
      </SettingRow>
    );
  };

  return (
    <SettingGroups>
      <SettingGroup
        title={t({
          message: "Gmail appearance",
          comment:
            "Title of the group of Settings that hide or change parts of how the Gmail page looks",
        })}
        description={t({
          message:
            "These change how Gmail looks in Meru. Your Gmail settings stay the same.",
          comment:
            "Description of the Gmail appearance group in Settings: these settings change only what Meru shows, never the person's settings in Gmail",
        })}
      >
        <Rows>
          {[
            switchRow(
              "hidePromoBanner",
              t({
                message: "Hide promotions",
                comment:
                  "Label of the switch in Settings that hides the promotional banners Google shows above the inbox, such as offers to upgrade to Google Workspace",
              }),
              t({
                message: "Hides offers from Google above your inbox.",
                comment:
                  "Description of the Hide promotions switch in Settings",
              })
            ),
            switchRow(
              "hideUpgradeButton",
              t({
                message: "Hide Upgrade button",
                comment:
                  "Label of the switch in Settings that hides the Upgrade button Gmail shows at the top of its page; Upgrade is the label of Gmail's button, written as Gmail writes it, not Meru Pro's",
              }),
              undefined
            ),
            switchRow(
              "hideOutOfOfficeBanner",
              t({
                message: "Hide out-of-office banner",
                comment:
                  "Label of the switch in Settings that hides Gmail's out-of-office banner. The out-of-office banner is the one Gmail shows while an out-of-office reply is on, so it follows Gmail's word for it",
              }),
              t({
                message:
                  "Hide the out-of-office banner at the top of the window.",
                comment:
                  "Description, the line under the Hide out-of-office banner switch in Settings. The out-of-office banner is the one Gmail shows while an out-of-office reply is on, so it follows Gmail's word for it",
              })
            ),
            switchRow(
              "hideInboxFooter",
              t({
                message: "Hide inbox footer",
                comment:
                  "Label of the switch in Settings that hides the footer Gmail shows under the inbox",
              }),
              t({
                message:
                  "Hides the storage and account details below your inbox.",
                comment:
                  "Description of the Hide inbox footer switch in Settings: Gmail's footer shows the storage used, policies and account activity",
              })
            ),
            switchRow(
              "extendDarkTheme",
              t({
                message: "Extend Gmail's dark theme",
                comment:
                  "Label of the switch in Settings that darkens the parts of Gmail its own dark theme leaves white, such as emails, the conversation view and the compose window",
              }),
              t({
                message:
                  "Darkens emails, the conversation view, the compose window, menus and dialogs that Gmail leaves white. Colors in emails are adjusted automatically, so some may look different from how the sender made them. Only works when Gmail itself is set to Dark.",
                comment:
                  "Description of the Extend Gmail's dark theme switch in Settings; Dark is the name of the theme chosen in Gmail's own settings, as Gmail writes it. Emails are shown dark by adjusting their colors, which only changes how they look on screen",
              })
            ),
            switchRow(
              "showSenderIcons",
              t({
                message: "Show sender icons",
                comment:
                  "Label of the switch in Settings that shows a small icon of each sender's website beside their name, in Gmail's list of emails and in Meru's Unified inbox",
              }),
              t({
                message:
                  "Shows each sender's website icon in your inbox. Meru fetches the icons itself, without your account.",
                comment:
                  "Description of the Show sender icons switch in Settings; the icon is the small logo of the website the sender's email address belongs to; Meru downloads each icon itself, without the person's Google account or anything of it",
              })
            ),
          ]}
        </Rows>
      </SettingGroup>
      <SettingGroup
        title={t({
          message: "Conversations",
          comment:
            "Title of the group of Settings for how Gmail shows an open conversation",
        })}
      >
        <Rows>
          {[
            switchRow(
              "reverseConversation",
              t({
                message: "Newest message first",
                comment:
                  "Label of the switch in Settings that shows an open Gmail conversation with its latest message at the top",
              }),
              t({
                message:
                  "Shows the newest message at the top of a conversation.",
                comment:
                  "Description of the Newest message first switch in Settings; only what Meru shows changes, not the order in Gmail",
              })
            ),
            switchRow(
              "moveAttachmentsToTop",
              t({
                message: "Show attachments first",
                comment:
                  "Label of the switch in Settings that shows each Gmail message's attachments above its text",
              }),
              t({
                message:
                  "Shows attachments above the message instead of below it.",
                comment:
                  "Description of the Show attachments first switch in Settings",
              })
            ),
            switchRow(
              "showTrimmedContent",
              t({
                message: "Show trimmed content",
                comment:
                  "Label of the switch in Settings that shows the quoted text Gmail trims; trimmed content is Gmail's own name for it",
              }),
              t({
                message:
                  "Shows the quoted text that Gmail hides behind the ••• button.",
                comment:
                  "Description of the Show trimmed content switch in Settings; ••• is the label of Gmail's button that shows trimmed content, kept as is",
              })
            ),
            switchRow(
              "loadClippedMessages",
              t({
                message: "Load clipped messages",
                comment:
                  "Label of the switch in Settings that shows a long email in full inside its conversation, where Gmail cuts it short ('clips' it, Gmail's own word)",
              }),
              t({
                message:
                  'Shows long emails in full instead of Gmail\'s "View entire message" link.',
                comment:
                  "Description of the Load clipped messages switch in Settings; View entire message is the text of Gmail's own link below an email it cut short, as Gmail writes it in English",
              })
            ),
          ]}
        </Rows>
      </SettingGroup>
      <SettingGroup
        title={t({
          message: "Compose",
          comment:
            "Title of the group of Settings for writing emails in Gmail; Compose is Gmail's own name for writing a new email",
        })}
      >
        <Rows>
          {[
            switchRow(
              "openComposeInNewWindow",
              t({
                message: "Compose in a new window",
                comment:
                  "Label of the switch in Settings that opens every new email in Gmail in a separate window, Gmail's own pop-out, instead of the box docked at the bottom of Gmail's page",
              }),
              t({
                message:
                  "Opens new emails in a separate window instead of at the bottom of Gmail.",
                comment:
                  "Description of the Compose in a new window switch in Settings; it covers Gmail's Compose button, Gmail's c key and Compose in Meru's Mail menu, not replies or forwards",
              })
            ),
            switchRow(
              "replyForwardInPopOut",
              t({
                message: "Reply and forward in a floating window",
                comment:
                  "Label of the switch in Settings that opens a reply or forward in Gmail's floating compose box docked at the bottom of its page, the one a new email opens in, instead of inline below the conversation; it is not a separate window",
              }),
              t({
                message:
                  "Opens replies and forwards at the bottom of Gmail, like a new email, instead of below the conversation.",
                comment:
                  "Description of the Reply and forward in a floating window switch in Settings; it applies to Gmail's Reply, Reply all and Forward buttons below a conversation; the reply opens docked at the bottom of Gmail's page where a new email opens, not in a separate window",
              })
            ),
            switchRow(
              "closeComposeWindowAfterSend",
              t({
                message: "Close compose window after sending",
                comment:
                  "Label of the switch in Settings that closes a compose window, one Meru opened for an email link or Gmail's pop-out, once its email is sent",
              }),
              t({
                message:
                  "Compose windows close after you send. You can still undo.",
                comment:
                  "Description of the Close compose window after sending switch in Settings; a compose window is a separate window for writing one email, opened for an email link or by Gmail's pop-out, not the one docked in Gmail's page; undo takes the send back, from a short notice in Meru's main window or Gmail's own in the window",
              })
            ),
          ]}
        </Rows>
      </SettingGroup>
      <SettingGroup
        title={t({
          message: "Verification codes",
          comment:
            "Title of the group of Settings for one-time codes found in new mail",
        })}
      >
        <Rows>
          {[
            switchRow(
              "verificationCodes",
              t({
                message: "Find verification codes",
                comment:
                  "Label of the switch in Settings that looks for a verification code in each new email",
              }),
              t({
                message:
                  "Shows a notification with the code when an email has one.",
                comment:
                  "Description of the Find verification codes switch in Settings",
              })
            ),
            switchRow(
              "verificationCodesDuringDoNotDisturb",
              t({
                message: "Show during Do Not Disturb",
                comment:
                  "Label of the switch in Settings that lets a verification code's notification show while Do Not Disturb or quiet hours hold other notifications",
              }),
              t({
                message:
                  "Shows codes even when Do Not Disturb or quiet hours are on.",
                comment:
                  "Description of the Show during Do Not Disturb switch in Settings; Do Not Disturb and quiet hours are the Notifications page's settings of those names",
              }),
              true
            ),
            choiceRow(
              "verificationCodeCopyMode",
              t({
                message: "Copy code",
                comment:
                  "Label of the menu in Settings choosing when a verification code is copied",
              }),
              undefined,
              VERIFICATION_CODE_COPY_MODES,
              copyModes,
              settings.verificationCodeCopyMode,
              (value) => {
                write({ key: "verificationCodeCopyMode", value });
              }
            ),
            choiceRow(
              "verificationCodeAfterCopy",
              t({
                message: "After copying",
                comment:
                  "Label of the menu in Settings choosing what is done with the email whose verification code was copied",
              }),
              t({
                message:
                  "Meru can occasionally mistake a regular email for one with a code.",
                comment:
                  "Description of the After copying menu in Settings, which can mark the email read or move it to Trash; it warns that a code found by mistake can act on a real email",
              }),
              VERIFICATION_CODE_AFTER_COPY,
              afterCopy,
              settings.verificationCodeAfterCopy,
              (value) => {
                write({ key: "verificationCodeAfterCopy", value });
              }
            ),
          ]}
        </Rows>
      </SettingGroup>
      <SettingGroup
        title={t({
          message: "Advanced",
          context: "Gmail page group",
          comment:
            "Title of the last group of Settings on the Gmail page, holding the row for the person's own CSS for Gmail",
        })}
      >
        <Rows>{[<UserStylesRow key="userStyles" />]}</Rows>
      </SettingGroup>
    </SettingGroups>
  );
};

/**
 * The person's own CSS for Gmail: opened in their editor or shown in its
 * folder from Edit's menu, with what main last found of the file.
 */
const UserStylesRow = () => {
  const { t } = useLingui();
  const file = useSettingsState("userStylesFile");
  const pro = useNeedsPro().capability("userStyles");
  // The renderer's own, so it goes as the page or the window does.
  const [failed, setFailed] = useState(false);

  const description = [
    t({
      message:
        "Add your own CSS to change how Gmail looks. Changes show the next time Gmail loads.",
      comment:
        "Description of the User styles row in Settings; the CSS file is applied to Gmail each time its page loads, so a Reload of Gmail's tab shows a change",
    }),
  ];

  if (file === "large") {
    description.push(
      t({
        message: "This file is over 256 KB, which can slow Gmail down.",
        comment:
          "Added to the User styles row's description in Settings while the person's CSS file for Gmail is larger than 256 kilobytes; Meru still applies it; KB is kilobytes",
      })
    );
  }

  if (file === "unreadable") {
    description.push(
      t({
        message: "Meru can't read this file.",
        comment:
          "Added to the User styles row's description in Settings while the person's CSS file for Gmail exists but Meru is not allowed to read it, so Gmail gets none of it",
      })
    );
  }

  const open = async (show: "editor" | "folder") => {
    setFailed(false);

    const opened = await settingsCalls()
      .openUserStyles({ show })
      .then((answer) => answer.opened)
      .catch(() => false);

    setFailed(!opened);
  };

  return (
    <SettingRow
      label={t({
        message: "User styles",
        comment:
          "Label of the row in Settings for the person's own CSS file, which Meru applies to Gmail's page",
      })}
      description={description.join(" ")}
      error={
        failed
          ? t({
              message: "Couldn't open the file.",
              comment:
                "Shown under the User styles row in Settings when the CSS file could not be created, opened or shown",
            })
          : undefined
      }
      disabled={pro}
      pro={pro}
    >
      {(ids) => (
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={pro}
            render={
              <Button
                variant="outline"
                size="sm"
                aria-describedby={ids.description || undefined}
              />
            }
          >
            {t({
              message: "Edit",
              // Apart from the app menu's Edit, which a language may name otherwise.
              context: "user styles",
              comment:
                "Button on the user styles row in Settings; opens a menu with Open in editor and Show in folder",
            })}
            <ChevronDownIcon data-icon="inline-end" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuGroup>
              <DropdownMenuItem
                onClick={() => {
                  void open("editor");
                }}
              >
                {t({
                  message: "Open in editor",
                  comment:
                    "Button in Settings that opens the person's CSS file for Gmail in the app their system uses for CSS files, creating the file if it does not exist",
                })}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  void open("folder");
                }}
              >
                {t({
                  message: "Show in folder",
                  context: "user styles",
                  comment:
                    "Button in Settings that shows the person's CSS file for Gmail in Finder, File Explorer or the file manager, creating the file if it does not exist",
                })}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </SettingRow>
  );
};
