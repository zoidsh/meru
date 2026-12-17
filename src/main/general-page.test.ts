import { describe, expect, it } from "vitest";

import { silentLog } from "#core/log.fake.ts";
import type { Platform } from "#core/platform.ts";

import { createGeneralPage } from "./general-page.ts";
import { createSettingsStore } from "./settings.ts";

/**
 * The page over a login item the test turns on and off as a person would in
 * System Settings, counting each time it tells its listeners.
 */
const setup = (platform: Platform = "darwin", loginOn = false) => {
  const system = { loginOn };
  const settings = createSettingsStore({
    initial: { version: 1 },
    save: () => Promise.resolve(),
    platform,
    log: silentLog,
  });
  const page = createGeneralPage({
    platform,
    loginItem: {
      real: true,
      isOn: () => system.loginOn,
      set: (on) => {
        system.loginOn = on;
      },
    },
    mailHandler: {
      real: true,
      isDefault: () => Promise.resolve(false),
      set: () => {},
      openSettings: () => Promise.resolve(),
    },
    settings,
    files: {
      systemFolder: () => "/Users/example/Downloads",
      usable: () => true,
    },
    home: "/Users/example",
    pickFolder: () => Promise.resolve(undefined),
    language: { system: () => "en", available: ["en"] },
    spellcheck: undefined,
    log: silentLog,
  });
  let notified = 0;

  page.onChange(() => {
    notified += 1;
  });

  return { system, page, notified: () => notified };
};

describe("open at login read again", () => {
  it("tells of a change made outside Meru once, and the page then shows it", () => {
    const { system, page, notified } = setup();

    system.loginOn = true;
    page.readOpenAtLogin();

    expect(notified()).toBe(1);
    expect(page.read([]).openAtLogin).toStrictEqual({ on: true, real: true });

    page.readOpenAtLogin();

    expect(notified()).toBe(1);
  });

  it("tells nothing when the system holds what it held at creation", () => {
    const { page, notified } = setup("darwin", true);

    page.readOpenAtLogin();

    expect(notified()).toBe(0);
  });

  it("tells of Meru's own change once, not again as it reads", () => {
    const { page, notified } = setup();

    page.setOpenAtLogin(true);
    page.readOpenAtLogin();

    expect(notified()).toBe(1);
    expect(page.read([]).openAtLogin?.on).toBeTruthy();
  });

  it("never tells on Linux, which has no login item", () => {
    const { system, page, notified } = setup("linux");

    system.loginOn = true;
    page.readOpenAtLogin();

    expect(notified()).toBe(0);
    expect(page.read([]).openAtLogin).toBeNull();
  });
});
