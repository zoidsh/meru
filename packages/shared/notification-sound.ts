import { ms } from "./ms";

// A renderer frozen by sleep keeps the requests sent to it and hands them all
// over at wake, where they would play over each other as one loud burst.
const SOUND_REQUEST_STALE_AFTER = ms("1s");

export function isSoundRequestStale(sentAt: number, now: number) {
  return Math.abs(now - sentAt) > SOUND_REQUEST_STALE_AFTER;
}
