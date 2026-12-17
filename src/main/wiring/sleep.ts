import type { Log } from "#core/log.ts";
import { createPower } from "#platform/power.ts";

import { createSleep } from "../sleep.ts";

/**
 * The system's sleep, which stops mail checks and notifications. Wired ahead
 * of every other resume listener, so a wake clears it and forgets what each
 * profile's mail had seen before any resync reads a feed.
 */
export const wireSleep = ({ log }: { log: Log }) =>
  createSleep({ power: createPower(), now: Date.now, log });
