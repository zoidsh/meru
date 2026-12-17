import { describe, expect, it } from "vitest";

import type { Platform } from "#core/platform.ts";

import { createMenuKeys } from "./menu-keys.ts";

const setup = (platform: Platform) => {
  let press: ((windowId: number | undefined) => boolean) | undefined;
  const keys = createMenuKeys({
    platform,
    watch: (open) => {
      press = open;
    },
  });
  let changes = 0;

  keys.serve((windowId) => windowId === 1);
  keys.serve((windowId) => windowId === 3);
  keys.onChange(() => {
    changes += 1;
  });

  return { keys, press, changes: () => changes };
};

describe(createMenuKeys, () => {
  it("takes a key in a window with a menu button and counts it for that window alone", () => {
    const { keys, press, changes } = setup("win32");

    expect([press?.(1), press?.(1), press?.(3)]).toStrictEqual([
      true,
      true,
      true,
    ]);
    expect([
      keys.requests(1),
      keys.requests(3),
      keys.requests(undefined),
      changes(),
    ]).toStrictEqual([2, 1, 0, 3]);
  });

  it("leaves the key to the page in any other window, or in none", () => {
    const { keys, press, changes } = setup("linux");

    expect([press?.(2), press?.(undefined)]).toStrictEqual([false, false]);
    expect([keys.requests(2), changes()]).toStrictEqual([0, 0]);
  });

  it("watches no key on macOS, whose menu bar has F10 and Alt to itself", () => {
    const { keys, press } = setup("darwin");

    expect([press, keys.requests(1)]).toStrictEqual([undefined, 0]);
  });
});
