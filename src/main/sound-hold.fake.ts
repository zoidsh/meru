import type { SoundHold } from "./sound-hold.ts";

/** A hold that never holds and never has, for a test of something else. */
export const noHold: Pick<SoundHold, "heldSince" | "endedAt"> = {
  // oxlint-disable-next-line unicorn/no-useless-undefined -- the hold's answer while off
  heldSince: () => undefined,
  // oxlint-disable-next-line unicorn/no-useless-undefined -- the hold's answer before any has ended
  endedAt: () => undefined,
};
