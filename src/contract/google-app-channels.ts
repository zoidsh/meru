// Apart from the schema in google-app.ts, so the Google apps' preload carries
// no zod.

export const GOOGLE_APP_CHANNELS = {
  /** Page to main: a `GoogleAppNotification` the page asked to show. */
  notification: "google-app:notification",
} as const;

/** The most of each text the page sends; main cuts what it shows shorter. */
export const GOOGLE_APP_TEXT_MAX = 4096;

/** What the page asked to show, as `new Notification` or `showNotification` was given it. */
export interface GoogleAppNotification {
  title: string;
  body?: string | undefined;
  /** One with the same tag from the same page takes its place. */
  tag?: string | undefined;
  silent?: boolean | undefined;
  /** Kept until it is dismissed, where the system lets an app choose. */
  requireInteraction?: boolean | undefined;
}
