import { globalShortcut } from "electron";
import { noop } from "es-toolkit";

import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";

/** Keys held for the whole system, whichever app is in front. */
export interface GlobalShortcuts {
  /** False when the key could not be taken, as when another app holds it. */
  register: (accelerator: string, listener: () => void) => boolean;
  unregister: (accelerator: string) => void;
}

export const createGlobalShortcuts = (): GlobalShortcuts => ({
  register: (accelerator, listener) =>
    globalShortcut.register(accelerator, listener),
  unregister: (accelerator) => {
    globalShortcut.unregister(accelerator);
  },
});

/**
 * For a run under the background flag, whose desktop other sessions share:
 * a key taken there would be taken from them, so nothing is registered.
 */
export const createWithheldGlobalShortcuts = (log: Log): GlobalShortcuts => ({
  register: (accelerator) => {
    log("global-shortcut-withheld", { accelerator: scrub.token(accelerator) });

    return true;
  },
  unregister: noop,
});

/** What the end-to-end build holds, on the main process's global as `meruTestGlobalShortcuts`. */
export interface CapturedGlobalShortcuts {
  /** Each key registered now and what pressing it runs. */
  held: Map<string, () => void>;
}

/** The end-to-end build's keys, which a test reads and presses; none reaches the system. */
export const createCapturedGlobalShortcuts = (): GlobalShortcuts => {
  const captured: CapturedGlobalShortcuts = { held: new Map() };

  Reflect.set(globalThis, "meruTestGlobalShortcuts", captured);

  return {
    register: (accelerator, listener) => {
      captured.held.set(accelerator, listener);

      return true;
    },
    unregister: (accelerator) => {
      captured.held.delete(accelerator);
    },
  };
};
