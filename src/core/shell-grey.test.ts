import { describe, expect, it } from "vitest";

import { PROFILE_COLORS } from "./profile-color.ts";
import { SHELL_GREY, windowControlsColors } from "./shell-grey.ts";
import { contrastRatio, tonalTokens } from "./tonal-tint.ts";

describe(windowControlsColors, () => {
  it("untinted, is the shell grey with shadcn's foreground, light and dark", () => {
    expect([
      windowControlsColors(false),
      windowControlsColors(true),
    ]).toStrictEqual([
      { color: SHELL_GREY.light, symbolColor: "#0a0a0a" },
      { color: SHELL_GREY.dark, symbolColor: "#fafafa" },
    ]);
  });

  it("tinted, is the profile's tonal frame and the text drawn on it", () => {
    const [blue = ""] = PROFILE_COLORS;

    expect(windowControlsColors(true, blue)).toStrictEqual({
      color: tonalTokens(blue, "dark").shell,
      symbolColor: tonalTokens(blue, "dark").foreground,
    });
  });

  it("draws glyphs that read on the frame for every profile colour and theme", () => {
    const ratios = [undefined, ...PROFILE_COLORS].flatMap((tint) =>
      [false, true].map((isDark) => {
        const { color, symbolColor } = windowControlsColors(isDark, tint);

        return contrastRatio(color, symbolColor);
      })
    );

    expect(Math.min(...ratios)).toBeGreaterThanOrEqual(4.5);
  });

  it("under a contrast theme, is the theme's window and text colours whatever the theme and tint", () => {
    const [blue = ""] = PROFILE_COLORS;
    const contrast = { window: "#000000", windowText: "#ffffff" };

    expect([
      windowControlsColors(false, undefined, contrast),
      windowControlsColors(true, blue, contrast),
    ]).toStrictEqual([
      { color: "#000000", symbolColor: "#ffffff" },
      { color: "#000000", symbolColor: "#ffffff" },
    ]);
  });
});
