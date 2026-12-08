// Apart from shell.ts, so the shell renderer checks a sound with this schema
// alone and bundles none of the calls' and slices'.

import { z } from "zod/mini";

import { NOTIFICATION_SOUNDS, soundVolumeSchema } from "#core/sounds.ts";

/** Main to the shell, on `SHELL_CHANNELS.sound`: play this sound now. */
export const soundRequestSchema = z.object({
  sound: z.enum(NOTIFICATION_SOUNDS),
  volume: soundVolumeSchema,
});

export type SoundRequest = z.output<typeof soundRequestSchema>;

/**
 * Main to the shell, on `SHELL_CHANNELS.sound`: a `SoundRequest` numbered for
 * its reply, with main's `Date.now()` as it was sent.
 */
export const soundMessageSchema = z.extend(soundRequestSchema, {
  id: z.int().check(z.nonnegative()),
  sentAt: z.number(),
});

/**
 * Shell to main, on `SHELL_CHANNELS.soundPlayed`: whether the sound `id` names
 * started playing, and `stale` when it was refused for arriving too late.
 */
export const soundPlayedSchema = z.strictObject({
  id: z.int().check(z.nonnegative()),
  played: z.boolean(),
  stale: z.optional(z.literal(true)),
});

export type SoundPlayed = z.output<typeof soundPlayedSchema>;
