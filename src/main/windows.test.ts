import path from "node:path";

import { describe, expect, it } from "vitest";

import { WINDOW_ICON } from "#core/app-identity.ts";
import type { Platform } from "#core/platform.ts";

import { openingOptions } from "./windows.ts";

const opened = (platform: Platform) =>
  openingOptions({
    displays: {
      getAll: () => [
        {
          workArea: { x: 0, y: 0, width: 1920, height: 1080 },
          primary: true,
        },
      ],
    },
    saved: undefined,
    defaultSize: { width: 1280, height: 800 },
    minimumSize: { width: 480, height: 320 },
    title: "Meru",
    platform,
    backgroundColor: "#ebebeb",
  });

describe(openingOptions, () => {
  it("gives a window on Linux Meru's icon, the file beside main's bundle", () => {
    expect(opened("linux").icon).toBe(
      path.join(import.meta.dirname, WINDOW_ICON)
    );
  });

  it("leaves the icon to the bundle on macOS and the executable on Windows", () => {
    expect([opened("darwin").icon, opened("win32").icon]).toStrictEqual([
      undefined,
      undefined,
    ]);
  });
});
