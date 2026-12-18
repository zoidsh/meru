import { describe, expect, it } from "vitest";

import { SETTINGS_CALLS, SETTINGS_STATE } from "./settings.ts";

const accepts =
  (schema: { safeParse: (value: unknown) => { success: boolean } }) =>
  (value: unknown) =>
    schema.safeParse(value).success;

const setInBrowser = (app: string) =>
  accepts(SETTINGS_CALLS.setAppInDefaultBrowser.request)({
    profileId: null,
    app,
    on: true,
  });

describe("the settings contract", () => {
  it("sends to the default browser only an app the dialog offers, never Gmail or My Account", () => {
    expect([
      setInBrowser("drive"),
      setInBrowser("gemini"),
      setInBrowser("gmail"),
      setInBrowser("myaccount"),
    ]).toStrictEqual([true, true, false, false]);
  });

  it("takes a new app value of one of the page's settings, checked by that setting's schema", () => {
    const update = accepts(SETTINGS_CALLS.update.request);

    expect([
      update({ key: "notifications", value: false }),
      update({ key: "notificationSound", value: "bloom" }),
      update({
        key: "quietHours",
        value: [{ start: "22:00", end: "07:00", days: [1, 2] }],
      }),
      update({ key: "notificationSoundVolume", value: 0.05 }),
      update({ key: "notificationSoundVolume", value: 1 }),
    ]).toStrictEqual([true, true, true, true, true]);
  });

  it("takes the Gmail page's settings, checked by each one's schema", () => {
    const update = accepts(SETTINGS_CALLS.update.request);

    expect([
      update({ key: "hidePromoBanner", value: false }),
      update({ key: "extendDarkTheme", value: true }),
      update({ key: "verificationCodes", value: false }),
      update({ key: "verificationCodeCopyMode", value: "immediately" }),
      update({ key: "verificationCodeCopyMode", value: "notificationClick" }),
      update({ key: "verificationCodeAfterCopy", value: "trash" }),
      update({ key: "hideInboxFooter", value: "no" }),
      update({ key: "verificationCodeCopyMode", value: "later" }),
      update({ key: "verificationCodeAfterCopy", value: true }),
      update({ key: "hideGmailLogo", value: false }),
    ]).toStrictEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
  });

  it("takes the Menu Bar & Dock page's settings, checked by each one's schema", () => {
    const update = accepts(SETTINGS_CALLS.update.request);

    expect([
      update({ key: "dockIcon", value: false }),
      update({ key: "tray", value: true }),
      update({ key: "trayUnreadCount", value: false }),
      update({ key: "trayIconColor", value: "light" }),
      update({ key: "trayJumpsToUnread", value: true }),
      update({ key: "dockIcon", value: "hidden" }),
      update({ key: "trayIconColor", value: "blue" }),
      update({ key: "tray", value: 0 }),
    ]).toStrictEqual([true, true, true, true, true, false, false, false]);
  });

  it("takes the Appearance page's settings, checked by each one's schema", () => {
    const update = accepts(SETTINGS_CALLS.update.request);

    expect([
      update({ key: "theme", value: "dark" }),
      update({ key: "profileTint", value: false }),
      update({ key: "titlebarNewTab", value: false }),
      update({ key: "titlebarUnifiedInbox", value: true }),
      update({ key: "titlebarDownloads", value: false }),
      update({ key: "titlebarDoNotDisturb", value: true }),
      update({ key: "theme", value: "sepia" }),
      update({ key: "profileTint", value: "on" }),
      update({ key: "titlebarDownloads", value: 1 }),
    ]).toStrictEqual([true, true, true, true, true, true, false, false, false]);
  });

  it("refuses a value of the wrong kind, a setting off the page and anything malformed", () => {
    const update = accepts(SETTINGS_CALLS.update.request);

    expect([
      update({ key: "notifications", value: "yes" }),
      update({ key: "notificationSound", value: "trumpet" }),
      update({ key: "quietHours", value: [{ start: "25:00", end: "07:00" }] }),
      update({
        key: "quietHours",
        value: [{ start: "22:00", end: "07:00", days: [7] }],
      }),
      update({ key: "notificationSoundVolume", value: 0 }),
      update({ key: "notificationSoundVolume", value: 1.5 }),
      update({ key: "trayIcon", value: false }),
      update({ key: "unifiedInbox", value: true }),
      update({ key: "version", value: 2 }),
      update({ value: true }),
      update(undefined),
    ]).toStrictEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it("takes a profile's own value of one of the page's settings, checked by that setting's schema, and which to clear", () => {
    const setOverride = accepts(SETTINGS_CALLS.setOverride.request);
    const clearOverride = accepts(SETTINGS_CALLS.clearOverride.request);

    expect([
      setOverride({ profileId: "work", key: "notifications", value: false }),
      setOverride({ profileId: "work", key: "quietHours", value: [] }),
      clearOverride({ profileId: "work", key: "notificationSound" }),
    ]).toStrictEqual([true, true, true]);
  });

  it("refuses an override of an app-only setting, a value of the wrong kind or no profile", () => {
    const setOverride = accepts(SETTINGS_CALLS.setOverride.request);
    const clearOverride = accepts(SETTINGS_CALLS.clearOverride.request);

    expect([
      setOverride({ profileId: "work", key: "trayIcon", value: "dark" }),
      setOverride({ profileId: "work", key: "notifications", value: "no" }),
      setOverride({ profileId: "", key: "notifications", value: false }),
      setOverride({ key: "notifications", value: false }),
      setOverride({
        profileId: "work",
        key: "notificationSoundVolume",
        value: 0.5,
      }),
      setOverride({ profileId: "work", key: "unifiedInbox", value: false }),
      clearOverride({ profileId: "work", key: "verificationCodes" }),
      clearOverride({ profileId: "work", key: "notificationSoundVolume" }),
      clearOverride({ profileId: "work", key: "unifiedInbox" }),
      clearOverride({ profileId: "work" }),
    ]).toStrictEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it("sends each profile's own values of the page's settings, only those", () => {
    const { profiles } = SETTINGS_STATE;
    const work = {
      id: "work",
      name: "Work",
      color: "#ff6227",
      colorName: "orange",
      enabled: true,
      asleep: false,
      checkMail: true,
      unifiedInbox: true,
      mail: { status: "ok", address: "work@example.org" },
      savedSearches: [],
      bookmarks: [],
      labelColors: [],
      titlebarApps: [],
      overrides: { notificationSound: "bloom" },
    };

    expect([
      profiles.safeParse([work]).success,
      profiles.safeParse([
        { ...work, overrides: { notificationSound: "trumpet" } },
      ]).success,
      profiles.parse([
        {
          ...work,
          overrides: {
            trayIcon: "dark",
            notificationSoundVolume: 0.5,
            unifiedInbox: false,
          },
        },
      ])[0]?.overrides,
    ]).toStrictEqual([true, false, {}]);
  });

  it("tells a profile's mail by one of its statuses, with an address or null", () => {
    const [entry] = SETTINGS_STATE.profiles.parse([
      {
        id: "work",
        name: "Work",
        color: "#ff6227",
        colorName: "orange",
        enabled: true,
        asleep: true,
        checkMail: false,
        unifiedInbox: false,
        mail: { status: "notChecked", address: null },
        savedSearches: [],
        bookmarks: [],
        labelColors: [],
        titlebarApps: [],
        overrides: {},
      },
    ]);
    const withMail = (mail: unknown) =>
      SETTINGS_STATE.profiles.safeParse([{ ...entry, mail }]).success;

    expect([
      entry?.mail,
      withMail({ status: "signedOut", address: null }),
      withMail({ status: "asleep", address: null }),
      withMail({ status: "ok" }),
    ]).toStrictEqual([
      { status: "notChecked", address: null },
      true,
      false,
      false,
    ]);
  });

  it("sets a listed profile's Check mail, Unified inbox and sleep by its id and a boolean", () => {
    const setCheckMail = accepts(SETTINGS_CALLS.setCheckMail.request);
    const setUnifiedInbox = accepts(SETTINGS_CALLS.setUnifiedInbox.request);
    const setAsleep = accepts(SETTINGS_CALLS.setAsleep.request);

    expect([
      setCheckMail({ profileId: "work", on: false }),
      setCheckMail({ profileId: "", on: false }),
      setUnifiedInbox({ profileId: "work", on: false }),
      setUnifiedInbox({ profileId: "work", on: "no" }),
      setUnifiedInbox({ on: true }),
      setAsleep({ profileId: "work", asleep: true }),
      setAsleep({ profileId: "work", asleep: "yes" }),
    ]).toStrictEqual([true, false, true, false, false, true, false]);
  });

  it("adds, renames and removes a saved search by the profile's and the search's ids", () => {
    const add = accepts(SETTINGS_CALLS.addSavedSearch.request);
    const answer = accepts(SETTINGS_CALLS.addSavedSearch.response);
    const rename = accepts(SETTINGS_CALLS.renameSavedSearch.request);
    const remove = accepts(SETTINGS_CALLS.removeSavedSearch.request);

    expect([
      add({ profileId: "work", query: "is:unread", name: "" }),
      add({ profileId: "work", query: "is:unread" }),
      answer(null),
      answer("duplicate"),
      answer("taken"),
      rename({ profileId: "work", searchId: "s1", name: "Unread" }),
      rename({ profileId: "work", searchId: "", name: "Unread" }),
      remove({ profileId: "work", searchId: "s1" }),
      remove({ profileId: "work" }),
    ]).toStrictEqual([
      true,
      false,
      true,
      true,
      false,
      true,
      false,
      true,
      false,
    ]);
  });

  it("moves a saved search or a bookmark to a place from 0, and removes a bookmark, by the profile's and the entry's ids", () => {
    const moveSearch = accepts(SETTINGS_CALLS.moveSavedSearch.request);
    const moveBookmark = accepts(SETTINGS_CALLS.moveBookmark.request);
    const removeBookmark = accepts(SETTINGS_CALLS.removeBookmark.request);

    expect([
      moveSearch({ profileId: "work", searchId: "s1", toIndex: 0 }),
      moveSearch({ profileId: "work", searchId: "s1", toIndex: -1 }),
      moveSearch({ profileId: "work", searchId: "s1", toIndex: 1.5 }),
      moveBookmark({ profileId: "work", bookmarkId: "b1", toIndex: 2 }),
      moveBookmark({ profileId: "work", bookmarkId: "", toIndex: 2 }),
      moveBookmark({ profileId: "work", bookmarkId: "b1" }),
      removeBookmark({ profileId: "work", bookmarkId: "b1" }),
      removeBookmark({ profileId: "work" }),
    ]).toStrictEqual([true, false, false, true, false, false, true, false]);
  });

  it("sends a profile's saved searches with a name or null", () => {
    const { profiles } = SETTINGS_STATE;
    const withSearches = (savedSearches: unknown) =>
      profiles.safeParse([
        {
          id: "work",
          name: "Work",
          color: "#ff6227",
          colorName: "orange",
          enabled: true,
          asleep: false,
          checkMail: true,
          unifiedInbox: true,
          mail: { status: "ok", address: null },
          savedSearches,
          bookmarks: [],
          labelColors: [],
          titlebarApps: [],
          overrides: {},
        },
      ]).success;

    expect([
      withSearches([
        { id: "a", query: "is:unread", name: null },
        { id: "b", query: "has:attachment", name: "Files" },
      ]),
      withSearches([{ id: "a", query: "is:unread" }]),
    ]).toStrictEqual([true, false]);
  });

  it("switches Do Not Disturb on or off and nothing else", () => {
    const setDoNotDisturb = accepts(SETTINGS_CALLS.setDoNotDisturb.request);

    expect([
      setDoNotDisturb({ on: true }),
      setDoNotDisturb({ on: false }),
      setDoNotDisturb({}),
      setDoNotDisturb({ on: "until 14:30" }),
    ]).toStrictEqual([true, true, false, false]);
  });

  it("previews one of Meru's sounds, never the system's, none or another", () => {
    const previewSound = accepts(SETTINGS_CALLS.previewSound.request);

    expect([
      previewSound({ sound: "bloom" }),
      previewSound({ sound: "nod" }),
      previewSound({ sound: "system" }),
      previewSound({ sound: "none" }),
      previewSound({ sound: "trumpet" }),
      previewSound({ sound: "bloom", volume: 2 }),
      previewSound({}),
    ]).toStrictEqual([true, true, false, false, false, true, false]);
  });

  it("shows a test notification for the app or a profile named by its id", () => {
    const showTest = accepts(SETTINGS_CALLS.showTestNotification.request);

    expect([
      showTest({ profileId: null }),
      showTest({ profileId: "work" }),
      showTest({ profileId: "" }),
      showTest({ profileId: 3 }),
      showTest({}),
    ]).toStrictEqual([true, true, false, false, false]);
  });

  it("sends the pages' settings, and only them", () => {
    const { settings } = SETTINGS_STATE;
    const values = {
      notifications: true,
      notificationSender: true,
      notificationSubject: true,
      notificationSummary: true,
      notificationImportantOnly: false,
      quietHours: [],
      notificationSound: "welcome",
      otherNotificationSound: "nod",
      unreadBadge: true,
      inboxCategories: "primary",
      unreadCountSection: "inbox",
      notificationSoundVolume: 0.5,
      googleAppNotifications: true,
      hidePromoBanner: true,
      hideUpgradeButton: false,
      hideOutOfOfficeBanner: false,
      hideInboxFooter: true,
      extendDarkTheme: true,
      showSenderIcons: false,
      reverseConversation: false,
      moveAttachmentsToTop: true,
      showTrimmedContent: false,
      loadClippedMessages: false,
      openComposeInNewWindow: true,
      replyForwardInPopOut: false,
      closeComposeWindowAfterSend: false,
      verificationCodes: true,
      verificationCodesDuringDoNotDisturb: true,
      verificationCodeCopyMode: "notificationClick",
      verificationCodeAfterCopy: "nothing",
      language: "system",
      spellcheckLanguages: ["de"],
      openInBackground: true,
      swipeNavigation: true,
      downloadsSaveAs: true,
      downloadsShowInFolder: false,
      downloadsNotification: false,
      downloadsNotificationClick: "openFile",
      downloadsFolder: "/Users/example/Mail",
      theme: "dark",
      profileTint: false,
      unreadBadges: false,
      linuxWindowControls: "hide",
      titlebarNewTab: true,
      titlebarUnifiedInbox: false,
      titlebarSavedSearches: false,
      titlebarDownloads: true,
      titlebarDoNotDisturb: false,
      titlebarAppsDisplay: "collapsed",
      titlebarAppsPlacement: "titlebar",
      dockIcon: false,
      tray: true,
      trayUnreadCount: true,
      trayIconColor: "dark",
      trayJumpsToUnread: false,
      blockAds: true,
      blockTrackers: false,
      confirmLinks: true,
      openAppsInMeru: false,
      appsInDefaultBrowser: ["drive"],
      openAppsIn: "windows",
      showWindowsInSidebar: false,
      showLinksMark: false,
      gmailUnreadBadge: "whenInactive",
      sleepIdleTabs: "chosen",
      sleepAfter: "6h",
      hardwareAcceleration: false,
      systemScreenPicker: false,
      keepSignedIn: false,
      autoUpdate: false,
      updateChannel: "beta",
    };

    expect([
      settings.safeParse(values).success,
      Object.keys(
        settings.parse({
          ...values,
          trayIcon: true,
          unifiedInbox: false,
          trustedSites: ["https://a.example"],
        })
      ).toSorted(),
    ]).toStrictEqual([true, Object.keys(values).toSorted()]);
  });

  it("takes a section, or a profile's page, to open", () => {
    const openPage = accepts(SETTINGS_CALLS.openPage.request);

    expect([
      openPage({ section: "profiles", profileId: null }),
      openPage({ section: "profiles", profileId: "work" }),
      openPage({ section: "notifications", profileId: null }),
      openPage({ section: "gmail", profileId: null }),
      openPage({ section: "general", profileId: null }),
      openPage({ section: "shortcuts", profileId: null }),
      openPage({ section: "about", profileId: null }),
      openPage({ section: "profiles", profileId: "" }),
      openPage({ section: "profiles" }),
    ]).toStrictEqual([true, true, true, true, true, true, true, false, false]);
  });

  it("copies one of the About page's values by name, never text the window sends", () => {
    const copy = accepts(SETTINGS_CALLS.copyAboutValue.request);

    expect([
      copy({ item: "version" }),
      copy({ item: "operatingSystem" }),
      copy({ item: "licenseKey" }),
      copy({ text: "anything" }),
    ]).toStrictEqual([true, true, false, false]);
  });

  it("takes a profile's new name, one of the profile colours, and a place from 0", () => {
    const rename = accepts(SETTINGS_CALLS.renameProfile.request);
    const color = accepts(SETTINGS_CALLS.setProfileColor.request);
    const move = accepts(SETTINGS_CALLS.moveProfile.request);
    const remove = accepts(SETTINGS_CALLS.removeProfile.request);

    expect([
      rename({ profileId: "work", name: "Job" }),
      rename({ profileId: "work" }),
      color({ profileId: "work", color: "violet" }),
      color({ profileId: "work", color: "red" }),
      color({ profileId: "work", color: "#2d52d2" }),
      move({ profileId: "work", toIndex: 0 }),
      move({ profileId: "work", toIndex: -1 }),
      move({ profileId: "work", toIndex: 1.5 }),
      remove({ profileId: "work" }),
      remove({ profileId: "" }),
    ]).toStrictEqual([
      true,
      false,
      true,
      false,
      false,
      true,
      false,
      false,
      true,
      false,
    ]);
  });
});
