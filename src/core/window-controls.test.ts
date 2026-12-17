import { describe, expect, it } from "vitest";

import {
  automaticWindowControls,
  decorationLayoutOf,
  gsettingsStringOf,
  supportingWindowOf,
  windowControlsShown,
  windowManagerNameOf,
} from "./window-controls.ts";
import type { WindowControlsSignals } from "./window-controls.ts";

const NOTHING: WindowControlsSignals = {
  windowManager: undefined,
  desktops: [],
  tilingSocket: false,
  buttonLayout: undefined,
};

const automatic = (signals: Partial<WindowControlsSignals>) =>
  automaticWindowControls({ ...NOTHING, ...signals });

describe(automaticWindowControls, () => {
  it("shows them when nothing is known, the likelier desktop to be wrong about", () => {
    expect(automatic({})).toBeTruthy();
  });

  it("hides them under a tiling window manager named on X11, a suffix or case of its own included", () => {
    expect(automatic({ windowManager: "i3-gaps" })).toBeFalsy();
    expect(automatic({ windowManager: "dwm" })).toBeFalsy();
    expect(automatic({ windowManager: "Hyprland" })).toBeFalsy();
  });

  it("shows them under a stacking one unless its layout names no button", () => {
    expect(automatic({ windowManager: "KWin" })).toBeTruthy();
    expect(
      automatic({
        windowManager: "Mutter (X11)",
        buttonLayout: "appmenu:close",
      })
    ).toBeTruthy();
    expect(
      automatic({ windowManager: "GNOME Shell", buttonLayout: "appmenu:" })
    ).toBeFalsy();
  });

  it("trusts a stacking manager's name over a tiling desktop's variable", () => {
    expect(
      automatic({ windowManager: "Openbox", tilingSocket: true })
    ).toBeTruthy();
  });

  it("matches only whole names, so a name holding a tiling one is not tiling", () => {
    expect(automatic({ windowManager: "riverside" })).toBeTruthy();
  });

  it("hides them under sway, Hyprland or i3 by their socket, as on Wayland where no manager is named", () => {
    expect(automatic({ tilingSocket: true })).toBeFalsy();
  });

  it("hides them where the desktop's name is a tiling manager's", () => {
    expect(automatic({ desktops: ["sway"] })).toBeFalsy();
    expect(automatic({ desktops: ["niri"] })).toBeFalsy();
    expect(automatic({ desktops: ["ubuntu", "GNOME"] })).toBeTruthy();
  });

  it("falls to the layout: an empty side or no button hides them, a named button shows them", () => {
    expect(automatic({ buttonLayout: ":" })).toBeFalsy();
    expect(automatic({ buttonLayout: "" })).toBeFalsy();
    expect(automatic({ buttonLayout: "appmenu:" })).toBeFalsy();
    expect(
      automatic({ buttonLayout: ":minimize,maximize,close" })
    ).toBeTruthy();
    expect(automatic({ buttonLayout: "close:" })).toBeTruthy();
  });
});

describe(windowControlsShown, () => {
  it("follows Automatic's answer for Automatic and overrides it for Show and Hide", () => {
    expect(windowControlsShown("auto", true)).toBeTruthy();
    expect(windowControlsShown("auto", false)).toBeFalsy();
    expect(windowControlsShown("show", false)).toBeTruthy();
    expect(windowControlsShown("hide", true)).toBeFalsy();
  });
});

describe("reading the desktop's answers", () => {
  it("takes the supporting window's id and the manager's name from xprop", () => {
    expect(
      supportingWindowOf("_NET_SUPPORTING_WM_CHECK: window id # 0x400001\n")
    ).toBe("0x400001");
    expect(
      supportingWindowOf("_NET_SUPPORTING_WM_CHECK:  not found.\n")
    ).toBeUndefined();
    expect(windowManagerNameOf('_NET_WM_NAME = "Openbox"\n')).toBe("Openbox");
    expect(windowManagerNameOf("_NET_WM_NAME:  not found.\n")).toBeUndefined();
  });

  it("unquotes gsettings' string, keeping an empty one as no buttons", () => {
    expect(gsettingsStringOf("'appmenu:close'\n")).toBe("appmenu:close");
    expect(gsettingsStringOf("''\n")).toBe("");
    expect(gsettingsStringOf("")).toBeUndefined();
  });

  it("finds gtk-decoration-layout in a settings.ini", () => {
    expect(
      decorationLayoutOf(
        "[Settings]\ngtk-theme-name=Adwaita\ngtk-decoration-layout = close,minimize:\n"
      )
    ).toBe("close,minimize:");
    expect(
      decorationLayoutOf("[Settings]\ngtk-theme-name=Adwaita\n")
    ).toBeUndefined();
  });
});
