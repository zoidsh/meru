import { describe, expect, it } from "vitest";

import {
  mainWindowMinimumSize,
  ownWindowMinimumSize,
  titlebarInsets,
} from "./titlebar.ts";

describe(mainWindowMinimumSize, () => {
  it("keeps macOS at 576 by 375 and gives Windows and Linux the width their window controls and menu button take", () => {
    expect(
      (["darwin", "win32", "linux"] as const).map(mainWindowMinimumSize)
    ).toStrictEqual([
      { width: 576, height: 375 },
      { width: 673, height: 375 },
      { width: 649, height: 375 },
    ]);
  });
});

describe(ownWindowMinimumSize, () => {
  it("keeps macOS at 480 by 320 and gives Windows and Linux the width their window controls take", () => {
    expect(
      (["darwin", "win32", "linux"] as const).map(ownWindowMinimumSize)
    ).toStrictEqual([
      { width: 480, height: 320 },
      { width: 545, height: 320 },
      { width: 521, height: 320 },
    ]);
  });
});

describe(titlebarInsets, () => {
  it("starts clear of the traffic lights on macOS and from the window controls' free area elsewhere", () => {
    expect([titlebarInsets("darwin"), titlebarInsets("win32")]).toStrictEqual([
      { "--titlebar-start": "80px", "--titlebar-end": "0.5rem" },
      {
        "--titlebar-start": "calc(env(titlebar-area-x, 0px) + 8px)",
        "--titlebar-end":
          "calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + 0.5rem)",
      },
    ]);
  });
});
