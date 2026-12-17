import type { Log } from "#core/log.ts";
import type { Power } from "#platform/power.ts";

export interface Sleep {
  /** Whether the system is between its `suspend` and its `resume`. */
  asleep: () => boolean;
  /** When the last `resume` came, in milliseconds since the epoch; none before one has. */
  wokeAt: () => number | undefined;
  /**
   * Called at each `resume`, once `asleep` reads false, in the order added and
   * ahead of every resume listener the power was given after the sleep.
   */
  onWake: (listener: () => void) => void;
}

/**
 * The system's sleep as its power events tell it: asleep from `suspend` to
 * `resume`. A `resume` with no `suspend` before it still tells each listener,
 * since one may come in a dark wake and nothing may rely on it being the real
 * wake.
 */
export const createSleep = ({
  power,
  now,
  log,
}: {
  power: Pick<Power, "onSuspend" | "onResume">;
  now: () => number;
  log: Log;
}): Sleep => {
  let asleep = false;
  let wokeAt: number | undefined;
  const listeners: (() => void)[] = [];

  power.onSuspend(() => {
    asleep = true;
    log("system-suspended");
  });
  power.onResume(() => {
    asleep = false;
    wokeAt = now();
    log("system-resumed");

    for (const listener of listeners) {
      listener();
    }
  });

  return {
    asleep: () => asleep,
    wokeAt: () => wokeAt,
    onWake: (listener) => {
      listeners.push(listener);
    },
  };
};
