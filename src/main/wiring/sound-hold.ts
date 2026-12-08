import type { Log } from "#core/log.ts";
import type { AppLifecycle } from "#platform/app.ts";
import { createPower } from "#platform/power.ts";

import { createSoundHold } from "../sound-hold.ts";
import { suiteIdleSeconds } from "./test-build.ts";

/**
 * The hold on every notification sound across the computer's sleep, following
 * the system's power events and the clock, stopped as the app quits.
 */
export const wireSoundHold = ({
  lifecycle,
  log,
}: {
  lifecycle: Pick<AppLifecycle, "onBeforeQuit">;
  log: Log;
}) => {
  const hold = createSoundHold({
    power: suiteIdleSeconds(createPower()),
    now: Date.now,
    log,
  });

  lifecycle.onBeforeQuit(hold.dispose);

  return hold;
};
