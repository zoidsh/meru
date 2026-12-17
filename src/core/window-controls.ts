/** Linux's Window controls setting, the default first. */
export const WINDOW_CONTROLS_CHOICES = ["auto", "show", "hide"] as const;

export type WindowControlsChoice = (typeof WINDOW_CONTROLS_CHOICES)[number];

/** What the Linux desktop says of itself, each `undefined` where it says nothing. */
export interface WindowControlsSignals {
  /** `_NET_WM_NAME` of the X11 window manager. */
  windowManager: string | undefined;
  /** `XDG_CURRENT_DESKTOP`'s names and `DESKTOP_SESSION`. */
  desktops: readonly string[];
  /** `SWAYSOCK`, `HYPRLAND_INSTANCE_SIGNATURE` or `I3SOCK` set. */
  tilingSocket: boolean;
  /** GNOME's `button-layout` or GTK's `gtk-decoration-layout`. */
  buttonLayout: string | undefined;
}

const TILING = [
  "i3",
  "ion3",
  "notion",
  "ratpoison",
  "stumpwm",
  "awesome",
  "qtile",
  "xmonad",
  "wmii",
  "dwm",
  "bspwm",
  "herbstluftwm",
  "sway",
  "hyprland",
  "river",
  "niri",
  "leftwm",
  "spectrwm",
];

const STACKING = [
  "kwin",
  "mutter",
  "gnome shell",
  "xfwm4",
  "openbox",
  "marco",
  "metacity",
  "muffin",
  "fluxbox",
  "icewm",
  "enlightenment",
  "blackbox",
  "compiz",
  "matchbox",
];

/**
 * Whole words in any case, since managers name themselves `KWin`, `i3-gaps`
 * or `Mutter (X11)`, and a short name must not match inside a longer one.
 */
const names = (value: string, list: readonly string[]) =>
  list.some((name) => new RegExp(`\\b${name}\\b`, "iu").test(value));

/**
 * No layout at all is no evidence, and a desktop that wants the buttons is
 * the far likelier one to be wrong about.
 */
const layoutWantsButtons = (layout: string | undefined) =>
  layout === undefined || /close|minimize|maximize/u.test(layout);

/**
 * Whether Automatic shows the window controls: not under a tiling window
 * manager, which draws none and wants none drawn, nor where the desktop's
 * button layout names no button.
 */
export const automaticWindowControls = ({
  windowManager,
  desktops,
  tilingSocket,
  buttonLayout,
}: WindowControlsSignals) => {
  if (windowManager !== undefined) {
    if (names(windowManager, TILING)) {
      return false;
    }

    if (names(windowManager, STACKING)) {
      return layoutWantsButtons(buttonLayout);
    }
  }

  if (tilingSocket || desktops.some((desktop) => names(desktop, TILING))) {
    return false;
  }

  return layoutWantsButtons(buttonLayout);
};

/** Whether a choice shows the controls, given what Automatic would. */
export const windowControlsShown = (
  choice: WindowControlsChoice,
  automatic: boolean
) => (choice === "auto" ? automatic : choice === "show");

/** The window id `xprop -root _NET_SUPPORTING_WM_CHECK` prints, if any. */
export const supportingWindowOf = (output: string) =>
  /0x[0-9a-f]+/iu.exec(output)?.[0];

/** The name `xprop -id <window> _NET_WM_NAME` prints, if any. */
export const windowManagerNameOf = (output: string) =>
  /"(?<name>.*)"/u.exec(output)?.groups?.name;

/** The value `gsettings get` prints for a string key, unquoted. */
export const gsettingsStringOf = (output: string) => {
  const value = output.trim();

  return value === "" ? undefined : value.replaceAll(/^'|'$/gu, "");
};

/** `gtk-decoration-layout` in a GTK `settings.ini`, if set. */
export const decorationLayoutOf = (ini: string) => {
  const value = /^\s*gtk-decoration-layout\s*=(?<layout>.*)$/mu
    .exec(ini)
    ?.groups?.layout?.trim();

  return value === "" ? undefined : value;
};
