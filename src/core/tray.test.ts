import { describe, expect, it } from "vitest";

import {
  closeHides,
  menuText,
  trayClick,
  trayEntries,
  trayImageName,
  trayImageNames,
  trayMenuOpensOnClick,
  trayToggle,
} from "./tray.ts";

const HOME = { id: "p0", name: "Home", unreadCount: 0 };
const WORK = { id: "p1", name: "Work", unreadCount: 3 };

describe(trayImageName, () => {
  it("is the menu bar's template on macOS, unread or not", () => {
    for (const hasUnread of [false, true]) {
      expect(
        trayImageName({
          platform: "darwin",
          hasUnread,
          color: "dark",
          isDark: true,
        })
      ).toBe("IconMenuBarTemplate.png");
    }
  });

  it("follows unread mail, as an icon on Windows and a PNG on Linux", () => {
    expect(
      trayImageName({
        platform: "win32",
        hasUnread: true,
        color: "light",
        isDark: false,
      })
    ).toBe("IconTrayUnread-Light.ico");
    expect(
      trayImageName({
        platform: "linux",
        hasUnread: false,
        color: "dark",
        isDark: true,
      })
    ).toBe("IconTray-Dark.png");
  });

  it("is light on a dark theme and dark on a light one under system", () => {
    expect(
      trayImageName({
        platform: "linux",
        hasUnread: false,
        color: "system",
        isDark: true,
      })
    ).toBe("IconTray-Light.png");
    expect(
      trayImageName({
        platform: "linux",
        hasUnread: false,
        color: "system",
        isDark: false,
      })
    ).toBe("IconTray-Dark.png");
  });
});

describe(trayImageNames, () => {
  it("is the template at both scales on macOS", () => {
    expect(trayImageNames("darwin")).toStrictEqual([
      "IconMenuBarTemplate.png",
      "IconMenuBarTemplate@2x.png",
    ]);
  });

  it("is each colour, read and unread, in the platform's format", () => {
    expect(trayImageNames("win32").toSorted()).toStrictEqual([
      "IconTray-Dark.ico",
      "IconTray-Light.ico",
      "IconTrayUnread-Dark.ico",
      "IconTrayUnread-Light.ico",
    ]);
    expect(trayImageNames("linux")).toHaveLength(4);
    expect(
      trayImageNames("linux").every((name) => name.endsWith(".png"))
    ).toBeTruthy();
  });
});

describe(trayEntries, () => {
  it("offers show and quit with no unread mail", () => {
    expect(
      trayEntries({
        profiles: [HOME],
        toggle: "show",
        doNotDisturb: undefined,
      })
    ).toStrictEqual([
      { kind: "profile", profileId: "p0", name: "Home", unreadCount: 0 },
      { kind: "separator" },
      { kind: "toggle", hides: false },
      { kind: "separator" },
      { kind: "quit" },
    ]);
  });

  it("lists several profiles in order, each with its count, and hides a shown window", () => {
    expect(
      trayEntries({
        profiles: [HOME, WORK, { id: "p2", name: "Out", unreadCount: null }],
        toggle: "hide",
        doNotDisturb: undefined,
      })
    ).toStrictEqual([
      { kind: "profile", profileId: "p0", name: "Home", unreadCount: 0 },
      { kind: "profile", profileId: "p1", name: "Work", unreadCount: 3 },
      { kind: "profile", profileId: "p2", name: "Out", unreadCount: 0 },
      { kind: "separator" },
      { kind: "toggle", hides: true },
      { kind: "separator" },
      { kind: "quit" },
    ]);
  });

  it("sets Do Not Disturb apart between the profiles and show or hide", () => {
    const doNotDisturb = {
      title: "Do Not Disturb",
      checked: true,
      available: true,
      needsPro: false,
    };

    expect(
      trayEntries({ profiles: [HOME], toggle: "hide", doNotDisturb })
    ).toStrictEqual([
      { kind: "profile", profileId: "p0", name: "Home", unreadCount: 0 },
      { kind: "separator" },
      { kind: "doNotDisturb", ...doNotDisturb },
      { kind: "separator" },
      { kind: "toggle", hides: true },
      { kind: "separator" },
      { kind: "quit" },
    ]);
  });
});

describe(trayToggle, () => {
  const shown = { visible: true, minimized: false };

  it("hides a window in front on every platform", () => {
    for (const platform of ["darwin", "win32", "linux"] as const) {
      expect(trayToggle({ platform, ...shown, appActive: true })).toBe("hide");
    }
  });

  it("shows a hidden or minimized window on every platform, active or not", () => {
    for (const platform of ["darwin", "win32", "linux"] as const) {
      for (const appActive of [false, true]) {
        expect(
          trayToggle({ platform, visible: false, minimized: false, appActive })
        ).toBe("show");
        expect(
          trayToggle({ platform, visible: true, minimized: true, appActive })
        ).toBe("show");
      }
    }
  });

  it("shows an open window on macOS while another app is in front", () => {
    expect(trayToggle({ platform: "darwin", ...shown, appActive: false })).toBe(
      "show"
    );
  });

  it("hides an open window on Windows and Linux whatever is in front, since clicking the tray takes the focus", () => {
    for (const platform of ["win32", "linux"] as const) {
      expect(trayToggle({ platform, ...shown, appActive: false })).toBe("hide");
    }
  });
});

describe(menuText, () => {
  it("keeps an ampersand as text on Windows and Linux", () => {
    expect(menuText("R&D", "win32")).toBe("R&&D");
    expect(menuText("A && B", "linux")).toBe("A &&&& B");
  });

  it("leaves it alone on macOS, which reads no access keys", () => {
    expect(menuText("R&D", "darwin")).toBe("R&D");
  });
});

describe(trayClick, () => {
  it("hides a shown window", () => {
    expect(
      trayClick({ toggle: "hide", jumpsToUnread: true, profiles: [WORK] })
    ).toStrictEqual({ kind: "hide" });
  });

  it("reveals a hidden one as it was", () => {
    expect(
      trayClick({
        toggle: "show",
        jumpsToUnread: false,
        profiles: [HOME, WORK],
      })
    ).toStrictEqual({ kind: "reveal" });
  });

  it("first selects the first profile with unread mail when asked to", () => {
    expect(
      trayClick({
        toggle: "show",
        jumpsToUnread: true,
        profiles: [HOME, WORK],
      })
    ).toStrictEqual({ kind: "reveal", profileId: "p1" });
    expect(
      trayClick({ toggle: "show", jumpsToUnread: true, profiles: [HOME] })
    ).toStrictEqual({ kind: "reveal" });
  });
});

describe(trayMenuOpensOnClick, () => {
  it("is so on Linux alone", () => {
    expect(trayMenuOpensOnClick("linux")).toBeTruthy();
    expect(trayMenuOpensOnClick("win32")).toBeFalsy();
    expect(trayMenuOpensOnClick("darwin")).toBeFalsy();
  });
});

describe(closeHides, () => {
  it("always hides on macOS until Meru quits", () => {
    expect(
      closeHides({ platform: "darwin", trayShown: false, quitting: false })
    ).toBeTruthy();
    expect(
      closeHides({ platform: "darwin", trayShown: true, quitting: true })
    ).toBeFalsy();
  });

  it("hides on Windows and Linux only while the tray is shown", () => {
    for (const platform of ["win32", "linux"] as const) {
      expect(
        closeHides({ platform, trayShown: true, quitting: false })
      ).toBeTruthy();
      expect(
        closeHides({ platform, trayShown: false, quitting: false })
      ).toBeFalsy();
      expect(
        closeHides({ platform, trayShown: true, quitting: true })
      ).toBeFalsy();
    }
  });
});
