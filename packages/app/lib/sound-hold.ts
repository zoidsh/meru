import { ms } from "@meru/shared/ms";

// The clock is noted this often so that a process frozen by sleep, which
// macOS may never tell about `suspend` or `resume`, still finds the gap.
export const SOUND_HOLD_TICK = ms("10s");
const CLOCK_JUMP = ms("1m");
const SOUND_HOLD_DURATION = ms("30s");
// Idle time comes in whole seconds, so input is only believed this far inside
// the hold, and rounding can only make a hold longer.
const IDLE_MARGIN_SECONDS = 2;

/*
 * Holds notification sounds from the computer's sleep until someone is back,
 * so mail found while it slept or in a dark wake never sounds, and nothing
 * waits to sound at once at wake. An idle time that counts on through sleep,
 * or is reset by the wake itself, reads as no input, so the hold stays.
 */
export function createSoundHold({
  now,
  idleSeconds,
}: {
  now: () => number;
  idleSeconds: () => number;
}) {
  let notedAt = now();
  let heldFrom: number | undefined;

  const tick = () => {
    const time = now();
    const elapsed = time - notedAt;

    if (elapsed > SOUND_HOLD_TICK + CLOCK_JUMP || elapsed < -CLOCK_JUMP) {
      heldFrom = time;
    }

    notedAt = time;
  };

  return {
    start() {
      heldFrom = now();
    },
    tick,
    isHeld() {
      tick();

      if (heldFrom === undefined) {
        return false;
      }

      const heldFor = now() - heldFrom;

      if (
        heldFor >= SOUND_HOLD_DURATION &&
        idleSeconds() <= Math.floor(heldFor / 1000) - IDLE_MARGIN_SECONDS
      ) {
        heldFrom = undefined;

        return false;
      }

      return true;
    },
  };
}
