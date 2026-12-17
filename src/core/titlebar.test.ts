import { describe, expect, it } from "vitest";

import { mainWindowMinimumSize } from "./titlebar.ts";

describe(mainWindowMinimumSize, () => {
  it("keeps macOS at 576 by 375 and gives Windows and Linux the width their window controls and menu button take", () => {
    expect(
      (["darwin", "win32", "linux"] as const).map(mainWindowMinimumSize)
    ).toStrictEqual([
      { width: 576, height: 375 },
      { width: 674, height: 375 },
      { width: 649, height: 375 },
    ]);
  });
});
