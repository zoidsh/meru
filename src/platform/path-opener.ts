import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { shell } from "electron";

const run = promisify(execFile);

/** Opens a file in the system's handler for its kind, as a double click does. */
export interface PathOpener {
  /** Rejects with the system's reason when it could not be opened. */
  open: (path: string) => Promise<void>;
  /**
   * Shows the file selected in Finder, File Explorer or the file manager.
   * Rejects only on macOS: Windows and Linux tell no failure.
   */
  reveal: (path: string) => Promise<void>;
}

/**
 * `shell.showItemInFolder` leaves Finder behind while Meru is not the
 * frontmost app, as when chosen from a notification; `open -R` brings it
 * forward.
 */
export const revealInFinder = async (path: string) => {
  await run("/usr/bin/open", ["-R", path]);
};

export const createPathOpener = (): PathOpener => ({
  open: async (path) => {
    const failure = await shell.openPath(path);

    if (failure !== "") {
      throw new Error(failure);
    }
  },
  reveal: async (path) => {
    if (process.platform === "darwin") {
      await revealInFinder(path);

      return;
    }

    shell.showItemInFolder(path);
  },
});

/** Each path the end-to-end build would have opened or shown, in order. */
export interface CapturedPathOpener {
  opened: string[];
  revealed: string[];
}

/**
 * The end-to-end build's, which opens and shows nothing; what would have
 * been is on the main process's global under `meruTestPathOpener`.
 */
export const createCapturedPathOpener = (): PathOpener => {
  const captured: CapturedPathOpener = { opened: [], revealed: [] };

  Reflect.set(globalThis, "meruTestPathOpener", captured);

  return {
    open: (path) => {
      captured.opened.push(path);

      return Promise.resolve();
    },
    reveal: (path) => {
      captured.revealed.push(path);

      return Promise.resolve();
    },
  };
};
