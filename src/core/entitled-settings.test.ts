import { describe, expect, it } from "vitest";

import {
  GATED_SETTINGS,
  entitledSetting,
  isFreeSound,
  settingCapability,
  settingWritable,
} from "./entitled-settings.ts";
import type { Capability } from "./entitlement.ts";
import { gmailFeatures } from "./gmail-views.ts";
import type { SettingKey } from "./settings.ts";

const free = () => false;
const pro = () => true;

describe(entitledSetting, () => {
  it("reads every stored value as found while its capability is held", () => {
    expect([
      entitledSetting("unifiedInbox", true, pro),
      entitledSetting("titlebarUnifiedInbox", true, pro),
      entitledSetting("theme", "dark", free),
    ]).toStrictEqual([true, true, "dark"]);
  });

  it("reads the unified inbox's settings as off without Meru Pro", () => {
    expect([
      entitledSetting("unifiedInbox", true, free),
      entitledSetting("titlebarUnifiedInbox", true, free),
    ]).toStrictEqual([false, false]);
  });

  it("holds nothing by quiet hours or important only, and hides the moon's button, without Meru Pro", () => {
    expect([
      entitledSetting("quietHours", [{ start: "22:00", end: "07:00" }], free),
      entitledSetting("notificationImportantOnly", true, free),
      entitledSetting("titlebarDoNotDisturb", true, free),
    ]).toStrictEqual([[], false, false]);
  });

  it("counts Primary alone without Meru Pro, whatever categories are stored, and writes the choice only with it", () => {
    expect([
      entitledSetting("inboxCategories", "all", free),
      entitledSetting("inboxCategories", "all", pro),
      settingWritable("inboxCategories", free),
      settingWritable("inboxCategories", pro),
    ]).toStrictEqual(["primary", "all", false, true]);
  });

  it("shows the inbox's count without Meru Pro, whatever section is stored, and writes the choice only with it", () => {
    expect([
      entitledSetting("unreadCountSection", "firstSection", free),
      entitledSetting("unreadCountSection", "firstSection", pro),
      settingWritable("unreadCountSection", free),
      settingWritable("unreadCountSection", pro),
    ]).toStrictEqual(["inbox", "firstSection", false, true]);
  });

  it("shows Meru's own screen picker without Meru Pro, whatever is stored", () => {
    expect([
      entitledSetting("systemScreenPicker", true, free),
      entitledSetting("systemScreenPicker", true, pro),
      settingWritable("systemScreenPicker", free),
    ]).toStrictEqual([false, true, false]);
  });

  it("hides the title bar's New tab button without Meru Pro, the free version opening no tab", () => {
    expect([
      entitledSetting("titlebarNewTab", true, free),
      entitledSetting("titlebarNewTab", true, pro),
      settingWritable("titlebarNewTab", free),
    ]).toStrictEqual([false, true, false]);
  });

  it("finds no verification code without Meru Pro, the settings under it read as stored", () => {
    expect([
      entitledSetting("verificationCodes", true, free),
      entitledSetting("verificationCodesDuringDoNotDisturb", false, free),
      entitledSetting("verificationCodeCopyMode", "immediately", free),
      entitledSetting("verificationCodeAfterCopy", "trash", free),
    ]).toStrictEqual([false, false, "immediately", "trash"]);
  });

  it("writes Show during Do Not Disturb only with verification codes, as the rows beside it", () => {
    expect([
      settingWritable("verificationCodesDuringDoNotDisturb", free),
      settingWritable("verificationCodesDuringDoNotDisturb", pro),
      settingWritable("verificationCodeAfterCopy", free),
    ]).toStrictEqual([false, true, false]);
  });

  it("plays each role's default without Meru Pro whatever sound was chosen, the system's included, and nothing for none", () => {
    expect([
      (["system", "duet", "welcome", "none"] as const).map((sound) =>
        entitledSetting("notificationSound", sound, free)
      ),
      (["system", "glint", "nod", "none"] as const).map((sound) =>
        entitledSetting("otherNotificationSound", sound, free)
      ),
    ]).toStrictEqual([
      ["welcome", "welcome", "welcome", "none"],
      ["nod", "nod", "nod", "none"],
    ]);
  });

  it("plays the chosen sound of each role with Meru Pro, and writes either only with it", () => {
    expect([
      entitledSetting("notificationSound", "duet", pro),
      entitledSetting("otherNotificationSound", "glint", pro),
      settingWritable("notificationSound", free),
      settingWritable("otherNotificationSound", free),
      settingWritable("otherNotificationSound", pro),
    ]).toStrictEqual(["duet", "glint", false, false, true]);
  });

  it("plays only each role's default sound free", () => {
    expect(
      (["welcome", "nod", "duet", "sip"] as const).map((sound) =>
        isFreeSound(sound)
      )
    ).toStrictEqual([true, true, false, false]);
  });

  it("blocks neither ads nor trackers without Meru Pro", () => {
    expect([
      entitledSetting("blockAds", true, free),
      entitledSetting("blockTrackers", true, free),
    ]).toStrictEqual([false, false]);
  });

  it("asks before no link without Meru Pro, the trusted sites read as stored", () => {
    expect([
      entitledSetting("confirmLinks", true, free),
      entitledSetting("trustedSites", ["https://example.com"], free),
    ]).toStrictEqual([false, ["https://example.com"]]);
  });

  it("opens no Google app in Meru without Meru Pro and sends none out by name, as stored with it", () => {
    expect([
      entitledSetting("openAppsInMeru", true, free),
      entitledSetting("appsInDefaultBrowser", ["drive"], free),
      entitledSetting("openAppsInMeru", true, pro),
      entitledSetting("appsInDefaultBrowser", ["drive"], pro),
      settingWritable("openAppsInMeru", free),
      settingWritable("appsInDefaultBrowser", free),
    ]).toStrictEqual([false, [], true, ["drive"], false, false]);
  });

  it("opens every new tab in the main window without Meru Pro and reads Show windows in the sidebar as stored, writing neither", () => {
    expect([
      entitledSetting("openAppsIn", "windows", free),
      entitledSetting("openAppsIn", "windows", pro),
      entitledSetting("showWindowsInSidebar", false, free),
      settingWritable("openAppsIn", free),
      settingWritable("showWindowsInSidebar", free),
    ]).toStrictEqual(["tabs", "windows", false, false, false]);
  });

  it("reads Show the links mark as stored without Meru Pro, unwritable, and writable with it", () => {
    expect([
      entitledSetting("showLinksMark", false, free),
      settingCapability("showLinksMark"),
      settingWritable("showLinksMark", free),
      settingWritable("showLinksMark", pro),
    ]).toStrictEqual([false, "workspaceApps", false, true]);
  });

  it("reads the Google app buttons' Display and Placement as stored without Meru Pro, writing neither", () => {
    expect([
      entitledSetting("titlebarAppsDisplay", "expanded", free),
      entitledSetting("titlebarAppsPlacement", "sidebar", free),
      settingCapability("titlebarAppsDisplay"),
      settingCapability("titlebarAppsPlacement"),
      settingWritable("titlebarAppsDisplay", free),
      settingWritable("titlebarAppsPlacement", free),
      settingWritable("titlebarAppsPlacement", pro),
    ]).toStrictEqual([
      "expanded",
      "sidebar",
      "workspaceApps",
      "workspaceApps",
      false,
      false,
      true,
    ]);
  });

  it("applies none of Gmail's page settings without Meru Pro but the inbox footer's hide, which was never Pro", () => {
    expect(
      gmailFeatures((feature) => entitledSetting(feature, true, free))
    ).toStrictEqual({
      hideInboxFooter: true,
      hidePromoBanner: false,
      hideUpgradeButton: false,
      hideOutOfOfficeBanner: false,
      reverseConversation: false,
      moveAttachmentsToTop: false,
      showTrimmedContent: false,
      extendDarkTheme: false,
      showSenderIcons: false,
      loadClippedMessages: false,
      replyForwardInPopOut: false,
      openComposeInNewWindow: false,
    });
    expect([
      settingWritable("showSenderIcons", free),
      settingWritable("loadClippedMessages", free),
      settingWritable("loadClippedMessages", pro),
      settingWritable("replyForwardInPopOut", free),
      settingWritable("replyForwardInPopOut", pro),
      settingWritable("openComposeInNewWindow", free),
      settingWritable("openComposeInNewWindow", pro),
    ]).toStrictEqual([false, false, true, false, true, false, true]);
    expect(
      gmailFeatures((feature) => entitledSetting(feature, true, pro))
    ).toStrictEqual(gmailFeatures(() => true));
  });

  it("asks only the capability the setting needs", () => {
    const asked: Capability[] = [];

    entitledSetting("titlebarUnifiedInbox", true, (capability) => {
      asked.push(capability);

      return true;
    });

    expect(asked).toStrictEqual(["unifiedInbox"]);
  });
});

describe(settingWritable, () => {
  it("refuses a gated setting without its capability and nothing else", () => {
    const gated = Object.keys(GATED_SETTINGS) as SettingKey[];

    expect([
      gated.map((key) => settingWritable(key, free)),
      gated.map((key) => settingWritable(key, pro)),
      settingWritable("theme", free),
      settingCapability("theme"),
    ]).toStrictEqual([
      gated.map(() => false),
      gated.map(() => true),
      true,
      undefined,
    ]);
  });
});
