import type { Capability } from "./entitlement.ts";
import type { SettingKey, SettingValue } from "./settings.ts";
import { DEFAULT_SOUNDS } from "./sounds.ts";
import type { NotificationSound } from "./sounds.ts";

const FREE_SOUNDS: readonly NotificationSound[] = Object.values(DEFAULT_SOUNDS);

/** Whether the free version plays the sound: each role's default alone. */
export const isFreeSound = (sound: NotificationSound) =>
  FREE_SOUNDS.includes(sound);

const NO_CUSTOM_SHORTCUTS = {};

interface GatedSetting<Key extends SettingKey> {
  capability: Capability;
  /**
   * What a run without the capability reads in place of the stored value,
   * which stays stored; absent for a key that does nothing on its own then,
   * whose stored value is read.
   */
  free?: (stored: SettingValue<Key>) => SettingValue<Key>;
}

/**
 * The settings that belong to a Pro capability: without it each reads as
 * `free` has it and none is written, so a license brings back what is stored.
 */
export const GATED_SETTINGS: {
  readonly [Key in SettingKey]?: GatedSetting<Key>;
} = {
  unifiedInbox: { capability: "unifiedInbox", free: () => false },
  titlebarUnifiedInbox: { capability: "unifiedInbox", free: () => false },
  titlebarSavedSearches: { capability: "savedSearches", free: () => false },
  quietHours: { capability: "notificationGates", free: () => [] },
  notificationImportantOnly: {
    capability: "notificationGates",
    free: () => false,
  },
  titlebarDoNotDisturb: { capability: "notificationGates", free: () => false },
  inboxCategories: { capability: "notificationGates", free: () => "primary" },
  unreadCountSection: { capability: "notificationGates", free: () => "inbox" },
  // Its command opens a tab, which the free version's one tab never does.
  titlebarNewTab: { capability: "workspaceApps", free: () => false },
  verificationCodes: { capability: "verificationCodes", free: () => false },
  verificationCodesDuringDoNotDisturb: { capability: "verificationCodes" },
  verificationCodeCopyMode: { capability: "verificationCodes" },
  verificationCodeAfterCopy: { capability: "verificationCodes" },
  // Each role's default at its volume, or nothing for a person who chose
  // none: never the system's sound, nor silence for a choice the run does not
  // offer.
  notificationSound: {
    capability: "notificationSound",
    free: (stored) => (stored === "none" ? "none" : DEFAULT_SOUNDS.newEmail),
  },
  otherNotificationSound: {
    capability: "notificationSound",
    free: (stored) => (stored === "none" ? "none" : DEFAULT_SOUNDS.other),
  },
  googleAppNotifications: {
    capability: "workspaceAppNotifications",
    free: () => false,
  },
  blockAds: { capability: "blocker", free: () => false },
  blockTrackers: { capability: "blocker", free: () => false },
  // Links open without asking; the trusted sites stay as stored, unwritten.
  confirmLinks: { capability: "linkConfirmation", free: () => false },
  trustedSites: { capability: "linkConfirmation" },
  // No Google app but Gmail opens in Meru without the capability anyway.
  openAppsInMeru: { capability: "workspaceApps", free: () => false },
  appsInDefaultBrowser: { capability: "workspaceApps", free: () => [] },
  openAppsIn: { capability: "workspaceApps", free: () => "tabs" },
  // The free version has no tab in a window of its own to list.
  showWindowsInSidebar: { capability: "workspaceApps" },
  // Nor a tab that opens a Google app's links to mark.
  showLinksMark: { capability: "workspaceApps" },
  // Nor a sidebar for Gmail's tile to sit in.
  gmailUnreadBadge: { capability: "workspaceApps" },
  // The free version's one tab is always on screen, so neither does anything.
  sleepIdleTabs: { capability: "workspaceApps" },
  sleepAfter: { capability: "workspaceApps" },
  // The free version shows no Google app button, whatever these say.
  titlebarAppsDisplay: { capability: "workspaceApps" },
  titlebarAppsPlacement: { capability: "workspaceApps" },
  // The footer's hide was never Pro, so it alone of Gmail's page applies.
  hidePromoBanner: { capability: "gmailPageSettings", free: () => false },
  hideUpgradeButton: { capability: "gmailPageSettings", free: () => false },
  hideOutOfOfficeBanner: {
    capability: "gmailPageSettings",
    free: () => false,
  },
  extendDarkTheme: { capability: "gmailPageSettings", free: () => false },
  reverseConversation: { capability: "gmailPageSettings", free: () => false },
  moveAttachmentsToTop: { capability: "gmailPageSettings", free: () => false },
  showTrimmedContent: { capability: "gmailPageSettings", free: () => false },
  showSenderIcons: { capability: "gmailPageSettings", free: () => false },
  loadClippedMessages: { capability: "gmailPageSettings", free: () => false },
  openComposeInNewWindow: {
    capability: "gmailPageSettings",
    free: () => false,
  },
  replyForwardInPopOut: { capability: "gmailPageSettings", free: () => false },
  closeComposeWindowAfterSend: {
    capability: "gmailPageSettings",
    free: () => false,
  },
  systemScreenPicker: { capability: "screenSharePicker", free: () => false },
  // Every command on its default key, the person's own kept for a license;
  // one object, so the keymap built from it is built once.
  customShortcuts: {
    capability: "shortcutCustomization",
    free: () => NO_CUSTOM_SHORTCUTS,
  },
};

/** The capability the setting needs, if any. */
export const settingCapability = (key: SettingKey): Capability | undefined =>
  GATED_SETTINGS[key]?.capability;

/** The value the run reads: the stored one, or the free one without the capability. */
export const entitledSetting = <Key extends SettingKey>(
  key: Key,
  stored: SettingValue<Key>,
  can: (capability: Capability) => boolean
): SettingValue<Key> => {
  const gated = GATED_SETTINGS[key] as GatedSetting<Key> | undefined;

  return gated?.free && !can(gated.capability) ? gated.free(stored) : stored;
};

/** Whether the run may write the setting. */
export const settingWritable = (
  key: SettingKey,
  can: (capability: Capability) => boolean
) => {
  const capability = settingCapability(key);

  return capability === undefined || can(capability);
};
