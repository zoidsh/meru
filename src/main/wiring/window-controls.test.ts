import { describe, expect, it } from "vitest";

import { recordedLog } from "#core/log.fake.ts";
import type { WindowControlsChoice } from "#core/window-controls.ts";

import { startWindowControls } from "./window-controls.ts";

const SWAY = {
  windowManager: undefined,
  desktops: ["sway"],
  tilingSocket: true,
  buttonLayout: undefined,
};

const settingsOf = (choice: WindowControlsChoice) => ({
  get: () => choice,
});

describe(startWindowControls, () => {
  it("on Linux decides from the desktop and the setting, telling Settings what Automatic would do, and logs it once", async () => {
    const { log, lines } = recordedLog();
    const started = startWindowControls({
      platform: "linux",
      log,
      read: () => Promise.resolve(SWAY),
    });

    await expect(started.decide(settingsOf("show"))).resolves.toStrictEqual({
      shown: true,
      state: { shown: true, automatic: false },
    });
    expect(lines).toStrictEqual([
      "window-controls choice=show automatic=false shown=true",
    ]);
  });

  it("elsewhere reads nothing of the desktop and always shows them", async () => {
    let reads = 0;
    const started = startWindowControls({
      platform: "win32",
      log: recordedLog().log,
      read: () => {
        reads += 1;

        return Promise.resolve(SWAY);
      },
    });

    await expect(started.decide(settingsOf("hide"))).resolves.toStrictEqual({
      shown: true,
      state: null,
    });
    expect(reads).toBe(0);
  });
});
