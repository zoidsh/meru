import { z } from "zod/mini";

import { GOOGLE_APP_TEXT_MAX } from "./google-app-channels.ts";
import type { GoogleAppNotification } from "./google-app-channels.ts";

export {
  GOOGLE_APP_CHANNELS,
  GOOGLE_APP_TEXT_MAX,
} from "./google-app-channels.ts";
export type { GoogleAppNotification } from "./google-app-channels.ts";

const text = z.string().check(z.maxLength(GOOGLE_APP_TEXT_MAX));

/** Page to main: a notification a Google app's page asked to show. */
export const GOOGLE_APP_NOTIFICATION_SCHEMA = z.strictObject({
  title: text,
  body: z.optional(text),
  tag: z.optional(text),
  silent: z.optional(z.boolean()),
  requireInteraction: z.optional(z.boolean()),
}) satisfies z.ZodMiniType<GoogleAppNotification>;
