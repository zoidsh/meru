import type { SettingsState } from "#contract/settings.ts";
import type { Log } from "#core/log.ts";
import type { Platform } from "#core/platform.ts";
import {
  automaticWindowControls,
  windowControlsShown,
} from "#core/window-controls.ts";
import type {
  WindowControlsChoice,
  WindowControlsSignals,
} from "#core/window-controls.ts";
import { readWindowControlsSignals } from "#platform/window-controls-signals.ts";

/** Whether this run draws the window controls, for every window with the overlay. */
export interface WindowControlsAtLaunch {
  shown: boolean;
  /** What the Settings window is told; `null` off Linux. */
  state: SettingsState["windowControls"];
}

/**
 * Starts reading what the Linux desktop says of itself at once, so its
 * commands overlap the stores' load; `decide` then settles the run's
 * window controls from it and the setting, once, since Electron sets a
 * window's controls only as it opens it.
 */
export const startWindowControls = ({
  platform,
  log,
  read = readWindowControlsSignals,
}: {
  platform: Platform;
  log: Log;
  read?: () => Promise<WindowControlsSignals>;
}) => {
  const signals = platform === "linux" ? read() : undefined;

  return {
    decide: async (settings: {
      get: (key: "linuxWindowControls") => WindowControlsChoice;
    }): Promise<WindowControlsAtLaunch> => {
      if (!signals) {
        return { shown: true, state: null };
      }

      const automatic = automaticWindowControls(await signals);
      const choice = settings.get("linuxWindowControls");
      const shown = windowControlsShown(choice, automatic);

      log("window-controls", { choice, automatic, shown });

      return { shown, state: { shown, automatic } };
    },
  };
};
