import type { App } from "./apps.ts";

/**
 * What every app's own pages get, by Electron's names. Any app may capture
 * the screen, as in v3, since the screen picker asks the person each time.
 */
const BASE: ReadonlySet<string> = new Set([
  "fullscreen",
  "clipboard-sanitized-write",
  "display-capture",
]);

/** What a user content origin is refused, whatever its app may. */
const READS_CLIPBOARD: ReadonlySet<string> = new Set([
  "clipboard-read",
  "deprecated-sync-clipboard-read",
]);

/** The media `media` may carry; anything else riding on it is refused. */
const MEDIA_TYPES: ReadonlySet<string> = new Set(["audio", "video"]);

export interface PermissionAsk {
  permission: string;
  /** The URL or origin of the frame asking, never of the page embedding it. */
  requestingUrl: string;
  /**
   * The URL or origin of the page the frame is in, which alone is judged for
   * `fullscreen`, when Electron says.
   */
  topLevelUrl?: string;
  /** For `media`, what it asks for, when Electron says. */
  mediaTypes?: readonly string[];
}

export const originOf = (url: string) => URL.parse(url)?.origin;

/**
 * Whether a page may have a permission: only a frame on an origin an app
 * claims, and only what that app needs, so a third-party frame inside an app,
 * an `about:blank` frame, or a page no app claims, gets nothing. Fullscreen
 * is judged by the page instead, so a video another site embeds in an app
 * can fill the screen; a frame can ask for it only if its parent let it.
 */
export const allowsPermission = (
  apps: readonly App[],
  { permission, requestingUrl, topLevelUrl, mediaTypes }: PermissionAsk
): boolean => {
  const origin = originOf(
    permission === "fullscreen" ? (topLevelUrl ?? requestingUrl) : requestingUrl
  );
  const claiming = apps.filter((app) =>
    app.claims.some(
      (claim) =>
        claim.origin === origin &&
        !(claim.userContent === true && READS_CLIPBOARD.has(permission))
    )
  );

  if (origin === undefined || claiming.length === 0) {
    return false;
  }

  if (
    permission === "media" &&
    mediaTypes?.some((type) => !MEDIA_TYPES.has(type))
  ) {
    return false;
  }

  return (
    BASE.has(permission) ||
    claiming.some((app) => app.permissions.includes(permission))
  );
};

/**
 * What every session's request and check handlers call. A request for
 * notifications is Chromium about to show one of its own, or a page asking
 * for them, so it is always refused: a Google app's page shows them through
 * Meru instead. A check, which is what the page reads as its permission,
 * grants them to an app that has them while `notifications` reads on, read at
 * each check so the page sees a change at its next look. The old paste is
 * only ever checked, synchronously, so a request for it is refused.
 */
export const sessionPermissions =
  (apps: readonly App[], notifications: () => boolean) =>
  (ask: PermissionAsk, request: boolean) => {
    if (ask.permission === "notifications") {
      return !request && allowsPermission(apps, ask) && notifications();
    }

    if (ask.permission === "deprecated-sync-clipboard-read") {
      return !request && allowsPermission(apps, ask);
    }

    return allowsPermission(apps, ask);
  };
