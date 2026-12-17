import { powerSaveBlocker } from "electron";
import { noop } from "es-toolkit";

import type { Log } from "#core/log.ts";

/** Keeps the display from sleeping, from `start` until the `stop` of its id. */
export interface DisplayAwake {
  start: () => number;
  stop: (id: number) => void;
}

export const createDisplayAwake = (): DisplayAwake => ({
  start: () => powerSaveBlocker.start("prevent-display-sleep"),
  stop: (id) => {
    powerSaveBlocker.stop(id);
  },
});

/**
 * For a run under the background flag, on a machine other sessions share:
 * nothing is held, and each start is logged.
 */
export const createWithheldDisplayAwake = (log: Log): DisplayAwake => ({
  start: () => {
    log("display-awake-withheld");

    return 0;
  },
  stop: noop,
});

/** What the end-to-end build holds, on the main process's global as `meruTestDisplayAwake`. */
export interface CapturedDisplayAwake {
  /** The ids started and not yet stopped. */
  held: Set<number>;
}

/** The end-to-end build's blocker, which a test reads; the system is never asked. */
export const createCapturedDisplayAwake = (): DisplayAwake => {
  const captured: CapturedDisplayAwake = { held: new Set() };
  let next = 0;

  Reflect.set(globalThis, "meruTestDisplayAwake", captured);

  return {
    start: () => {
      next += 1;
      captured.held.add(next);

      return next;
    },
    stop: (id) => {
      captured.held.delete(id);
    },
  };
};
