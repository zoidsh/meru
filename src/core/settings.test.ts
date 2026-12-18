import { describe, expect, it } from "vitest";

import {
  OVERRIDABLE_SETTING_KEYS,
  SETTINGS,
  SETTINGS_VERSION,
  clearOverride,
  clearProfileOverrides,
  decodeSettings,
  overridingProfiles,
  readSetting,
  writeOverride,
  writeSetting,
} from "./settings.ts";
import type { SettingDeclarations, Settings } from "./settings.ts";

const read = (value: unknown): Settings => {
  const decoded = decodeSettings(value);

  if (decoded.kind !== "read") {
    throw new Error(decoded.kind);
  }

  return decoded.value;
};

describe(decodeSettings, () => {
  it("reads a file as it was found, unknown keys included", () => {
    const file = { version: 1, trayIconColor: "dark", later: { a: 1 } };

    expect(decodeSettings(file)).toStrictEqual({ kind: "read", value: file });
  });

  it("leaves a newer version to the Meru that wrote it", () => {
    expect(decodeSettings({ version: 2, trayIconColor: [] })).toStrictEqual({
      kind: "newer",
      version: 2,
    });
  });

  it("cannot read garbage, a version below 1 or no Meru's, or a top level that is no object", () => {
    for (const value of [
      undefined,
      null,
      "settings",
      [],
      { trayIconColor: "dark" },
      { version: 0 },
      { version: -1 },
      { version: 1.5 },
      { version: "1" },
    ]) {
      expect(decodeSettings(value).kind).toBe("unreadable");
    }
  });
});

/** After copying as a file holding `file` reads it. */
const afterCopy = (file: Record<string, unknown>) =>
  readSetting(
    read({ version: 1, ...file }),
    "verificationCodeAfterCopy",
    "darwin"
  );

describe(readSetting, () => {
  it("is the default for a key the file does not hold", () => {
    expect(readSetting(read({ version: 1 }), "trayIconColor", "darwin")).toBe(
      "system"
    );
    expect(
      readSetting(read({ version: 1 }), "unreadBadge", "darwin")
    ).toBeTruthy();
  });

  it("reads After copying from the two switches a file before it held, Trash winning, until it holds a choice of its own", () => {
    expect([
      afterCopy({}),
      afterCopy({
        verificationCodeMarkRead: false,
        verificationCodeTrash: false,
      }),
      afterCopy({ verificationCodeMarkRead: true }),
      afterCopy({
        verificationCodeMarkRead: true,
        verificationCodeTrash: true,
      }),
      afterCopy({ verificationCodeTrash: "yes", verificationCodeMarkRead: 1 }),
      afterCopy({
        verificationCodeTrash: true,
        verificationCodeAfterCopy: "nothing",
      }),
      afterCopy({
        verificationCodeTrash: true,
        verificationCodeAfterCopy: "later",
      }),
    ]).toStrictEqual([
      "nothing",
      "nothing",
      "markRead",
      "trash",
      "nothing",
      "nothing",
      "trash",
    ]);
  });

  it("writes After copying alone, the two switches a file before it held left as found", () => {
    const written = writeSetting(
      read({ version: 1, verificationCodeTrash: true }),
      "verificationCodeAfterCopy",
      "markRead"
    );

    expect(written).toStrictEqual({
      version: 1,
      verificationCodeTrash: true,
      verificationCodeAfterCopy: "markRead",
    });
    expect(readSetting(written, "verificationCodeAfterCopy", "darwin")).toBe(
      "markRead"
    );
  });

  it("shows the tray by default everywhere but on macOS", () => {
    const settings = read({ version: 1 });

    expect(readSetting(settings, "tray", "darwin")).toBeFalsy();
    expect(readSetting(settings, "tray", "win32")).toBeTruthy();
    expect(readSetting(settings, "tray", "linux")).toBeTruthy();
  });

  it("holds a tray choice the file holds on every platform", () => {
    const settings = read({ version: 1, tray: true });

    expect(readSetting(settings, "tray", "darwin")).toBeTruthy();
    expect(
      readSetting(read({ version: 1, tray: false }), "tray", "linux")
    ).toBeFalsy();
  });

  it("follows the system's theme and tints with the profile's color by default, and reads a choice the file holds", () => {
    const defaults = read({ version: 1 });
    const chosen = read({
      version: 1,
      theme: "dark",
      profileTint: false,
    });
    const broken = read({
      version: 1,
      theme: "sepia",
      profileTint: "no",
    });

    expect(
      [defaults, chosen, broken].map((settings) => [
        readSetting(settings, "theme", "linux"),
        readSetting(settings, "profileTint", "linux"),
      ])
    ).toStrictEqual([
      ["system", true],
      ["dark", false],
      ["system", true],
    ]);
  });

  it("shows every titlebar button by default, and hides one the file turns off", () => {
    const keys = [
      "titlebarNewTab",
      "titlebarUnifiedInbox",
      "titlebarSavedSearches",
      "titlebarDownloads",
      "titlebarDoNotDisturb",
    ] as const;
    const off = read({ version: 1, titlebarDownloads: false });

    expect(
      keys.map((key) => [
        readSetting(read({ version: 1 }), key, "win32"),
        readSetting(off, key, "win32"),
      ])
    ).toStrictEqual([
      [true, true],
      [true, true],
      [true, true],
      [true, false],
      [true, true],
    ]);
  });

  it("shows the Google app buttons on Auto in both by default, reads a choice the file holds, and reads one it cannot as Auto, keeping it in the file", () => {
    const defaults = read({ version: 1 });
    const chosen = read({
      version: 1,
      titlebarAppsDisplay: "expanded",
      titlebarAppsPlacement: "sidebar",
    });
    const broken = read({
      version: 1,
      titlebarAppsDisplay: "grid",
      titlebarAppsPlacement: 2,
    });

    expect([
      ...[defaults, chosen, broken].map((settings) => [
        readSetting(settings, "titlebarAppsDisplay", "darwin"),
        readSetting(settings, "titlebarAppsPlacement", "darwin"),
      ]),
      [broken.titlebarAppsDisplay, broken.titlebarAppsPlacement],
    ]).toStrictEqual([
      ["auto", "auto"],
      ["expanded", "sidebar"],
      ["auto", "auto"],
      ["grid", 2],
    ]);
  });

  it("shows notifications with the sender, subject and summary by default", () => {
    for (const key of [
      "notifications",
      "notificationSender",
      "notificationSubject",
      "notificationSummary",
    ] as const) {
      expect(readSetting(read({ version: 1 }), key, "darwin")).toBeTruthy();
    }
  });

  it("plays Welcome for new email and Nod for other notifications at full volume by default, and reads any other choice the file holds", () => {
    const defaults = read({ version: 1 });

    expect([
      readSetting(defaults, "notificationSound", "linux"),
      readSetting(defaults, "otherNotificationSound", "linux"),
      readSetting(defaults, "notificationSoundVolume", "linux"),
    ]).toStrictEqual(["welcome", "nod", 1]);

    const chosen = read({
      version: 1,
      notificationSound: "none",
      otherNotificationSound: "hush",
      notificationSoundVolume: 0.05,
    });

    expect([
      readSetting(chosen, "notificationSound", "linux"),
      readSetting(chosen, "otherNotificationSound", "linux"),
      readSetting(chosen, "notificationSoundVolume", "linux"),
    ]).toStrictEqual(["none", "hush", 0.05]);
    expect(
      readSetting(
        read({ version: 1, notificationSound: "system" }),
        "notificationSound",
        "linux"
      )
    ).toBe("system");
  });

  it("reads a name it does not know, v3's among them, or the other role's, as that role's default, and keeps it in the file", () => {
    for (const unknown of ["linen", "breeze", "chime", "trumpet"]) {
      const settings = read({
        version: 1,
        notificationSound: unknown,
        otherNotificationSound: unknown,
      });

      expect([
        readSetting(settings, "notificationSound", "darwin"),
        readSetting(settings, "otherNotificationSound", "darwin"),
        settings.notificationSound,
      ]).toStrictEqual(["welcome", "nod", unknown]);
    }

    const swapped = read({
      version: 1,
      notificationSound: "nod",
      otherNotificationSound: "welcome",
    });

    expect([
      readSetting(swapped, "notificationSound", "darwin"),
      readSetting(swapped, "otherNotificationSound", "darwin"),
    ]).toStrictEqual(["welcome", "nod"]);
  });

  it("reads an unknown sound, and a volume out of range or not finite, as the default", () => {
    for (const file of [
      '{ "version": 1, "notificationSound": "bell", "notificationSoundVolume": 0 }',
      '{ "version": 1, "notificationSound": null, "notificationSoundVolume": 1.5 }',
      '{ "version": 1, "notificationSoundVolume": 1e999 }',
      '{ "version": 1, "notificationSoundVolume": -1e999 }',
      '{ "version": 1, "notificationSoundVolume": "0.5" }',
    ]) {
      const settings = read(JSON.parse(file));

      expect(readSetting(settings, "notificationSound", "darwin")).toBe(
        "welcome"
      );
      expect(readSetting(settings, "notificationSoundVolume", "darwin")).toBe(
        1
      );
    }
  });

  it("is the value the file holds", () => {
    const settings = read({
      version: 1,
      trayIconColor: "dark",
      unreadBadge: false,
    });

    expect(readSetting(settings, "trayIconColor", "darwin")).toBe("dark");
    expect(readSetting(settings, "unreadBadge", "darwin")).toBeFalsy();
  });

  it("is the default, in memory, for a value that does not parse", () => {
    const settings = read({
      version: 1,
      trayIconColor: "glass",
      unreadBadge: "yes",
    });

    expect(readSetting(settings, "trayIconColor", "darwin")).toBe("system");
    expect(readSetting(settings, "unreadBadge", "darwin")).toBeTruthy();
  });

  it("keeps sleeping profiles signed in by default and for a value no build wrote, which stays in the file, and reads it off where the file says so", () => {
    const odd = { version: 1, keepSignedIn: "sometimes" };

    expect(
      [{ version: 1 }, { version: 1, keepSignedIn: false }, odd].map((file) =>
        readSetting(read(file), "keepSignedIn", "linux")
      )
    ).toStrictEqual([true, false, true]);
    expect(writeSetting(read(odd), "unreadBadge", false)).toStrictEqual({
      ...odd,
      unreadBadge: false,
    });
  });

  it("reads a downloads folder that is not an absolute path as none chosen, and keeps it in the file", () => {
    const folders = [
      "/Users/example/Mail",
      String.raw`C:\Users\example\Mail`,
      "D:/Mail",
      String.raw`\\server\share\Mail`,
      "Mail",
      "./Mail",
      "",
    ];

    expect(
      folders.map((downloadsFolder) =>
        readSetting(
          read({ version: 1, downloadsFolder }),
          "downloadsFolder",
          "darwin"
        )
      )
    ).toStrictEqual([
      "/Users/example/Mail",
      String.raw`C:\Users\example\Mail`,
      "D:/Mail",
      String.raw`\\server\share\Mail`,
      null,
      null,
      null,
    ]);
    expect(read({ version: 1, downloadsFolder: "Mail" })).toStrictEqual({
      version: 1,
      downloadsFolder: "Mail",
    });
  });

  it("ignores a profile's override", () => {
    const settings = read({
      version: 1,
      trayIconColor: "dark",
      profiles: { p: { trayIconColor: "light" } },
    });

    expect(readSetting(settings, "trayIconColor", "darwin")).toBe("dark");
  });
});

describe("a profile's overrides", () => {
  it("are allowed for the notification, badge, Unified inbox, downloads folder and Google apps settings alone", () => {
    expect(OVERRIDABLE_SETTING_KEYS).toStrictEqual([
      "notifications",
      "notificationSender",
      "notificationSubject",
      "notificationSummary",
      "notificationImportantOnly",
      "quietHours",
      "notificationSound",
      "googleAppNotifications",
      "downloadsFolder",
      "unreadBadge",
      "inboxCategories",
      "unreadCountSection",
      "unifiedInbox",
      "openAppsInMeru",
      "appsInDefaultBrowser",
      "openAppsIn",
    ]);
  });

  it("start each profile's Google app notifications from the app value a file from before they were a profile's holds, a profile's own value read for it alone and the app value kept as found", () => {
    const settings = read({
      version: 1,
      googleAppNotifications: false,
      profiles: { p: { googleAppNotifications: true }, q: { other: 1 } },
    });
    const written = writeOverride(
      settings,
      "q",
      "googleAppNotifications",
      true
    );

    expect([
      readSetting(settings, "googleAppNotifications", "darwin", "p"),
      readSetting(settings, "googleAppNotifications", "darwin", "q"),
      readSetting(settings, "googleAppNotifications", "darwin", "r"),
      readSetting(written, "googleAppNotifications", "darwin", "q"),
      written.googleAppNotifications,
      readSetting(
        read({ version: 1 }),
        "googleAppNotifications",
        "darwin",
        "p"
      ),
    ]).toStrictEqual([true, false, false, true, false, true]);
  });

  it("open Google apps in tabs and show windows in the sidebar by default, a value no build wrote reading as the default, and a profile's own Open Google apps in read for it", () => {
    const settings = read({
      version: 1,
      openAppsIn: "popups",
      showWindowsInSidebar: "no",
      profiles: { p: { openAppsIn: "windows" }, q: { openAppsIn: 3 } },
    });

    expect([
      readSetting(read({ version: 1 }), "openAppsIn", "darwin"),
      readSetting(read({ version: 1 }), "showWindowsInSidebar", "darwin"),
      readSetting(settings, "openAppsIn", "darwin"),
      readSetting(settings, "showWindowsInSidebar", "darwin"),
      readSetting(settings, "openAppsIn", "darwin", "p"),
      readSetting(settings, "openAppsIn", "darwin", "q"),
    ]).toStrictEqual(["tabs", true, "tabs", true, "windows", "tabs"]);
  });

  it("count Primary alone by default, a value no build wrote reading as the default and kept in the file, and a profile's own choice read for it", () => {
    const settings = read({
      version: 1,
      inboxCategories: "updates",
      profiles: { p: { inboxCategories: "all" }, q: { inboxCategories: 3 } },
    });

    expect([
      readSetting(read({ version: 1 }), "inboxCategories", "darwin"),
      readSetting(settings, "inboxCategories", "darwin"),
      readSetting(settings, "inboxCategories", "darwin", "p"),
      readSetting(settings, "inboxCategories", "darwin", "q"),
      settings.inboxCategories,
    ]).toStrictEqual(["primary", "primary", "all", "primary", "updates"]);
  });

  it("show the inbox's count by default, a value no build wrote, v3's included, reading as the default and written back as found, and a profile's own choice read for it", () => {
    const settings = read({
      version: 1,
      unreadCountSection: "first-section",
      profiles: { p: { unreadCountSection: "firstSection" } },
    });

    expect([
      readSetting(read({ version: 1 }), "unreadCountSection", "darwin"),
      readSetting(settings, "unreadCountSection", "darwin"),
      readSetting(settings, "unreadCountSection", "darwin", "p"),
      readSetting(settings, "unreadCountSection", "darwin", "q"),
      writeSetting(settings, "notifications", false).unreadCountSection,
    ]).toStrictEqual([
      "inbox",
      "inbox",
      "firstSection",
      "inbox",
      "first-section",
    ]);
  });

  it("lists every profile's mail in the Unified inbox by default", () => {
    expect(
      readSetting(read({ version: 1 }), "unifiedInbox", "darwin")
    ).toBeTruthy();
  });

  it("are read for that profile, where they parse, and the app value otherwise", () => {
    const settings = read({
      version: 1,
      notifications: false,
      notificationSound: "duet",
      profiles: {
        p: { notifications: true, notificationSound: "kazoo" },
        q: "not an entry",
      },
    });

    expect(readSetting(settings, "notifications", "darwin", "p")).toBeTruthy();
    expect(readSetting(settings, "notifications", "darwin")).toBeFalsy();
    expect(
      readSetting(settings, "notifications", "darwin", "other")
    ).toBeFalsy();
    expect(readSetting(settings, "notifications", "darwin", "q")).toBeFalsy();
    expect(readSetting(settings, "notificationSound", "darwin", "p")).toBe(
      "duet"
    );
  });

  it("are not read for an app-only setting", () => {
    const settings = read({
      version: 1,
      trayIconColor: "dark",
      profiles: { p: { trayIconColor: "light" } },
    });

    expect(readSetting(settings, "trayIconColor", "darwin", "p")).toBe("dark");
  });

  it("read as absent under a profiles that is no object, or an inherited name", () => {
    for (const profiles of ["all", [{ notifications: false }], null, 3]) {
      const settings = read({ version: 1, profiles });

      expect(
        readSetting(settings, "notifications", "darwin", "0")
      ).toBeTruthy();
    }

    expect(
      readSetting(
        read({ version: 1, profiles: {} }),
        "notifications",
        "darwin",
        "toString"
      )
    ).toBeTruthy();
  });

  it("replace the app's quiet hours whole, an empty list included", () => {
    const settings = read({
      version: 1,
      quietHours: [{ start: "22:00", end: "07:00" }],
      profiles: {
        p: { quietHours: [{ start: "12:00", end: "13:00", days: [1] }] },
        q: { quietHours: [] },
      },
    });

    expect(readSetting(settings, "quietHours", "darwin", "p")).toStrictEqual([
      { start: "12:00", end: "13:00", days: [1] },
    ]);
    expect(readSetting(settings, "quietHours", "darwin", "q")).toStrictEqual(
      []
    );
  });
});

describe(writeOverride, () => {
  it("sets the profile's value, even the app's own, and keeps the rest of the file as found", () => {
    const found = {
      version: 1,
      unreadBadge: true,
      later: { kept: true },
      profiles: { q: { unreadBadge: "yes", later: [1] }, r: "odd" },
    };
    const written = writeOverride(read(found), "p", "unreadBadge", true);

    expect(read(structuredClone(written))).toStrictEqual({
      ...found,
      profiles: { ...found.profiles, p: { unreadBadge: true } },
    });

    const again = writeOverride(written, "q", "unreadBadge", false);

    expect(again.profiles).toStrictEqual({
      q: { unreadBadge: false, later: [1] },
      r: "odd",
      p: { unreadBadge: true },
    });
  });

  it("replaces a profiles or an entry that is no object with one", () => {
    expect(
      writeOverride(
        read({ version: 1, profiles: "all" }),
        "p",
        "notifications",
        false
      )
    ).toStrictEqual({ version: 1, profiles: { p: { notifications: false } } });
    expect(
      writeOverride(
        read({ version: 1, profiles: { p: [1] } }),
        "p",
        "notifications",
        false
      )
    ).toStrictEqual({ version: 1, profiles: { p: { notifications: false } } });
  });
});

describe(clearOverride, () => {
  it("deletes the key, then the entry and profiles once they are empty", () => {
    const settings = read({
      version: 1,
      profiles: {
        p: { notifications: false, unreadBadge: false },
        q: { unreadBadge: false },
      },
    });
    const once = clearOverride(settings, "p", "notifications");
    const twice = clearOverride(once, "p", "unreadBadge");
    const none = clearOverride(twice, "q", "unreadBadge");

    expect(once.profiles).toStrictEqual({
      p: { unreadBadge: false },
      q: { unreadBadge: false },
    });
    expect(twice.profiles).toStrictEqual({ q: { unreadBadge: false } });
    expect(none).toStrictEqual({ version: 1 });
  });

  it("keeps an entry's unknown keys, and leaves a file without the override as found", () => {
    const settings = read({
      version: 1,
      profiles: { p: { notifications: false, later: 1 }, q: "odd" },
    });

    expect(
      clearOverride(settings, "p", "notifications").profiles
    ).toStrictEqual({ p: { later: 1 }, q: "odd" });
    expect(clearOverride(settings, "q", "notifications")).toBe(settings);
    expect(clearOverride(settings, "z", "notifications")).toBe(settings);

    const odd = read({ version: 1, profiles: "all" });

    expect(clearOverride(odd, "p", "notifications")).toBe(odd);
  });
});

describe(clearProfileOverrides, () => {
  it("deletes the profile's entry, whatever it holds, and an empty profiles with it", () => {
    const settings = read({
      version: 1,
      profiles: { p: "odd", q: { unreadBadge: false } },
    });
    const once = clearProfileOverrides(settings, "p");

    expect(once).toStrictEqual({
      version: 1,
      profiles: { q: { unreadBadge: false } },
    });
    expect(clearProfileOverrides(once, "q")).toStrictEqual({ version: 1 });
    expect(clearProfileOverrides(once, "z")).toBe(once);
  });
});

describe(overridingProfiles, () => {
  it("lists the profiles whose override of the key parses", () => {
    const settings = read({
      version: 1,
      profiles: {
        p: { unreadBadge: false },
        q: { unreadBadge: "no" },
        r: { notifications: false },
        s: "odd",
        t: { unreadBadge: true },
      },
    });

    expect(overridingProfiles(settings, "unreadBadge")).toStrictEqual([
      "p",
      "t",
    ]);
    expect(
      overridingProfiles(read({ version: 1, profiles: 3 }), "unreadBadge")
    ).toStrictEqual([]);
  });
});

describe(writeSetting, () => {
  it("writes everything back as found but the key set, which then reads back", () => {
    const malformed = {
      version: 1,
      trayIconColor: "glass",
      unreadBadge: "yes",
      later: { kept: true },
      profiles: { p: "not an entry", q: { trayIconColor: 7, later: [1] } },
    };
    const changed = writeSetting(read(malformed), "unreadBadge", false);
    const reread = read(structuredClone(changed));

    expect(reread).toStrictEqual({ ...malformed, unreadBadge: false });
    expect(readSetting(reread, "unreadBadge", "darwin")).toBeFalsy();
    expect(readSetting(reread, "trayIconColor", "darwin")).toBe("system");
  });
});

describe("setting declarations", () => {
  it("refuses, as a type error, a setting named for the file's version or its profiles", () => {
    const declared = {
      tray: SETTINGS.tray,
      // @ts-expect-error -- `version` is the file's own
      version: SETTINGS.tray,
    } satisfies SettingDeclarations;
    const profiles = {
      // @ts-expect-error -- `profiles` is the file's own
      profiles: SETTINGS.unreadBadge,
    } satisfies SettingDeclarations;

    expect(Object.keys({ ...declared, ...profiles })).toHaveLength(3);
  });
});

describe("the settings file's version", () => {
  it("stays 1", () => {
    expect(
      SETTINGS_VERSION,
      "a store's version never changes: its shape only grows, read leniently (see the comment at the constant)"
    ).toBe(1);
  });
});
