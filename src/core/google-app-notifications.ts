import { withProfile } from "./notifications.ts";
import type { NoticeOptions } from "./notifications.ts";

/** The most of a page's title a notification shows, in characters. */
export const PAGE_TITLE_MAX = 200;

/** The most of a page's body a notification shows, in characters. */
export const PAGE_BODY_MAX = 1000;

// The line and paragraph separators break a line as a control does.
const BREAKS = /[\p{Cc}\u2028\u2029]+/gu;

// By which a page could make what shows read as something it is not: the
// marks that reorder text, and the characters that show as nothing.
const HIDDEN = /[\u061C\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/gu;

/**
 * The text as one plain line of at most `max` characters: each run of
 * controls and separators a space, the characters that reorder text or show
 * as nothing gone, trimmed, and an ellipsis where it was cut.
 */
export const plainLine = (text: string, max: number) => {
  const line = text.replaceAll(HIDDEN, "").replaceAll(BREAKS, " ").trim();
  const characters = [...line];

  return characters.length <= max
    ? line
    : `${characters
        .slice(0, max - 1)
        .join("")
        .trimEnd()}…`;
};

/**
 * What a Google app's notification shows: the app's name as its title, the
 * page's title and body as its lines, and the profile's name where new
 * mail's notifications put it.
 */
export const googleAppNotice = (
  appName: string,
  page: { title: string; body?: string | undefined },
  options: Pick<NoticeOptions, "profileName" | "hasSubtitle">
) =>
  withProfile(
    appName,
    [
      plainLine(page.title, PAGE_TITLE_MAX),
      plainLine(page.body ?? "", PAGE_BODY_MAX),
    ].filter((line) => line !== ""),
    options
  );
