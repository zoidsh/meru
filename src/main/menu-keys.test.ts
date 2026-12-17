import { describe, expect, it } from "vitest";

import type { Platform } from "#core/platform.ts";

import { createMenuKeys } from "./menu-keys.ts";

const setup = (platform: Platform) => {
  let press: ((windowId: number | undefined) => boolean) | undefined;
  const keys = createMenuKeys({
    platform,
    mainWindow: { hostId: 1 },
    watch: (open) => {
      press = open;
    },
  });
  let changes = 0;

  keys.onChange(() => {
    changes += 1;
  });

  return { keys, press, changes: () => changes };
};

describe(createMenuKeys, () => {
  it("takes a key in the main window and asks the shell for the menu once for each", () => {
    const { keys, press, changes } = setup("win32");

    expect([press?.(1), press?.(1)]).toStrictEqual([true, true]);
    expect([keys.requests(), changes()]).toStrictEqual([2, 2]);
  });

  it("leaves the key to the page in any other window, or in none", () => {
    const { keys, press, changes } = setup("linux");

    expect([press?.(2), press?.(undefined)]).toStrictEqual([false, false]);
    expect([keys.requests(), changes()]).toStrictEqual([0, 0]);
  });

  it("watches no key on macOS, whose menu bar has F10 and Alt to itself", () => {
    const { keys, press } = setup("darwin");

    expect([press, keys.requests()]).toStrictEqual([undefined, 0]);
  });
});
