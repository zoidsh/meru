import type { Log } from "#core/log.ts";
import type { Power } from "#platform/power.ts";

/**
 * How often the clock is noted, so a process frozen by sleep finds the gap,
 * and a hold may end with no sound to decide; short in the suite's build.
 */
export const WAKE_TICK = MERU_E2E_BUILD ? 1000 : 10_000;
/** How far past a tick the clock may move before the gap counts as a sleep. */
export const WAKE_GAP = 60_000;
/** The least a hold lasts after its latest trigger; short in the suite's build. */
export const WAKE_HOLD = MERU_E2E_BUILD ? 1000 : 30_000;
/**
 * Idle time comes in whole seconds, so input is only believed this far inside
 * the time since the trigger, and rounding can only make a hold longer.
 */
const IDLE_MARGIN_SECONDS = 2;

export type HoldSource = "suspend" | "resume" | "gap";

export interface SoundHold {
  /**
   * When the hold now on began, or `undefined` with none on. Asked at each
   * sound decision, it first notes the clock and ends a hold that may end.
   */
  heldSince: () => number | undefined;
  /** When the last hold ended, or `undefined` before any has. */
  endedAt: () => number | undefined;
  dispose: () => void;
}

/**
 * Holds every notification sound from the computer's sleep until the person is
 * back, so mail found while it slept, or in a dark wake, never sounds, and
 * nothing waits to sound at once at wake. `suspend`, `resume` and a gap in the
 * clock each start it, so it holds whichever of them a platform delivers; it
 * ends once `WAKE_HOLD` has passed since the latest and there was input since.
 * An idle time that counts on through sleep, or is reset by the wake itself,
 * reads as no input, so the hold stays.
 */
export const createSoundHold = ({
  power,
  now,
  log,
}: {
  power: Pick<Power, "onSuspend" | "onResume" | "idleSeconds">;
  now: () => number;
  log: Log;
}): SoundHold => {
  let noted = now();
  let since: number | undefined;
  let latest: number | undefined;
  let ended: number | undefined;

  const trigger = (source: HoldSource, at: number) => {
    since ??= at;
    latest = at;
    log("sound-hold", { source });
  };

  const hadInputSince = (at: number, time: number) =>
    power.idleSeconds() <= Math.floor((time - at) / 1000) - IDLE_MARGIN_SECONDS;

  const check = () => {
    const time = now();

    if (time - noted > WAKE_TICK + WAKE_GAP) {
      trigger("gap", time);
    }

    noted = time;

    if (
      latest !== undefined &&
      time - latest >= WAKE_HOLD &&
      hadInputSince(latest, time)
    ) {
      since = undefined;
      latest = undefined;
      ended = time;
    }
  };

  power.onSuspend(() => {
    trigger("suspend", now());
  });
  power.onResume(() => {
    trigger("resume", now());
  });

  const ticker = setInterval(check, WAKE_TICK);

  return {
    heldSince: () => {
      check();

      return since;
    },
    endedAt: () => ended,
    dispose: () => {
      clearInterval(ticker);
    },
  };
};
