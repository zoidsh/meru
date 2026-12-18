import { nativeTheme, systemPreferences } from "electron";

import type { ThemeChoice } from "#core/settings.ts";
import type { ContrastColors } from "#core/shell-grey.ts";

export interface Theme {
  /** Whether Meru's windows are dark: the theme chosen, else the system's. */
  isDark: () => boolean;
  /**
   * Whether the taskbar, where the tray icon sits, is dark whatever theme
   * Meru was given. Only Windows tells it apart; on Linux, once Meru is given
   * light or dark, Electron answers with Meru's.
   */
  systemIsDark: () => boolean;
  /**
   * Sets every window's theme, native menus and dialogs included, and what
   * `prefers-color-scheme` says in each page; "system" follows the system.
   */
  setSource: (source: ThemeChoice) => void;
  /**
   * The colours of the Windows contrast theme in force, which Chromium paints
   * pages in; none without one, and none off Windows, where no setting forces
   * a page's colours.
   */
  contrastColors: () => ContrastColors | undefined;
  /** Also told when a contrast theme is turned on, off or switched. */
  onChange: (listener: () => void) => void;
}

export const createTheme = (): Theme => ({
  isDark: () => nativeTheme.shouldUseDarkColors,
  systemIsDark: () =>
    process.platform === "win32"
      ? nativeTheme.shouldUseDarkColorsForSystemIntegratedUI
      : nativeTheme.shouldUseDarkColors,
  setSource: (source) => {
    nativeTheme.themeSource = source;
  },
  contrastColors: () => {
    if (process.platform !== "win32" || !nativeTheme.inForcedColorsMode) {
      return;
    }

    // `#RRGGBBAA`, while a window's colour takes `#RRGGBB`.
    return {
      window: systemPreferences.getColor("window").slice(0, 7),
      windowText: systemPreferences.getColor("window-text").slice(0, 7),
    };
  },
  onChange: (listener) => {
    nativeTheme.on("updated", listener);
  },
});
