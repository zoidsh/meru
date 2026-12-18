import { tonalTokens } from "./tonal-tint.ts";

/**
 * The shell's colour, behind the titlebar and the strip, light and dark. The
 * `--shell` token in `src/ui/styles.css` holds the same two values, which a
 * test keeps equal.
 */
export const SHELL_GREY = {
  light: "#ebebeb",
  dark: "#1d1d1d",
} as const;

/**
 * The window's own colour, which shows before the shell paints and as it
 * resizes: the frame the shell draws, the tonal shell of `tint`, the
 * profile's colour, or the grey without one.
 */
export const windowBackground = (isDark: boolean, tint?: string) => {
  if (tint === undefined) {
    return isDark ? SHELL_GREY.dark : SHELL_GREY.light;
  }

  return tonalTokens(tint, isDark ? "dark" : "light").shell;
};

/** shadcn's `--foreground`, light and dark, which the untinted frame keeps. */
export const SHELL_FOREGROUND = {
  light: "#0a0a0a",
  dark: "#fafafa",
} as const;

/** The window controls' colours: the frame's, and its text's for the glyphs. */
export interface WindowControlsColors {
  color: string;
  symbolColor: string;
}

/**
 * The window and text colours of the contrast theme in force, which Chromium
 * paints every page in, the frame included, in place of Meru's own.
 */
export interface ContrastColors {
  window: string;
  windowText: string;
}

/**
 * The overlay's colours over the frame `windowBackground` gives, or over the
 * contrast theme's window colour while one is on, since the overlay is not a
 * page and keeps whatever it is given.
 */
export const windowControlsColors = (
  isDark: boolean,
  tint?: string,
  contrast?: ContrastColors
): WindowControlsColors => {
  if (contrast) {
    return { color: contrast.window, symbolColor: contrast.windowText };
  }

  return {
    color: windowBackground(isDark, tint),
    symbolColor:
      tint === undefined
        ? SHELL_FOREGROUND[isDark ? "dark" : "light"]
        : tonalTokens(tint, isDark ? "dark" : "light").foreground,
  };
};
