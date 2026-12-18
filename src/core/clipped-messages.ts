import { DELEGATED_ID } from "./delegated-mailbox.ts";

/** The start of the name of each frame Meru adds for a clipped message. */
export const CLIPPED_FRAME_NAME = "meru-clipped-";

/**
 * No scripts, forms, pop-ups or top navigation. A click on one of the
 * message's links is the preload's, which sends it to main for the default
 * browser: Gmail's page's `frame-src` would block the frame from going to
 * most sites before main could see it.
 */
export const CLIPPED_FRAME_SANDBOX = "allow-same-origin";

/** Set on a frame once its message shows, which hides Gmail's clipped body. */
export const CLIPPED_FRAME_SHOWN = "data-meru-shown";

/** Past this height, in CSS pixels, the frame stops growing and scrolls. */
export const CLIPPED_FRAME_MAX_HEIGHT = 50_000;

/** A frame that has not loaded by then is taken away, Gmail's link kept. */
export const CLIPPED_FRAME_TIMEOUT_MS = 20_000;

/** The print view's message, which a page that is no print view lacks. */
export const PRINT_VIEW_MESSAGE = ".maincontent>.message";

/**
 * Hides all of Gmail's print view but the message's body: the account's
 * header and the subject above it, and the sender's and recipients' rows.
 * Its canvas is cleared, so the frame's own background shows behind the
 * message.
 * Written tight, since the Gmail preload carries it.
 */
export const PRINT_VIEW_CSS = `.bodycontainer>:not(.maincontent),.maincontent>:not(.message),${PRINT_VIEW_MESSAGE}>tbody>tr:not(:last-child){display:none!important}body{margin:0!important}html,body{background:transparent!important}`;

// A delegated mailbox's is assumed to sit under its own path, unprobed.
const PRINT_VIEW_PATH = new RegExp(
  String.raw`^/mail/u/\d{1,2}/(?:d/${DELEGATED_ID}/)?$`,
  "u"
);

/**
 * Gmail's print view of one message, as a URL to frame, when `href` is on
 * `origin`, the page's own, asks for `view=lg` alone and names one message
 * by `permmsgid`, which must be `messageId`, a `data-message-id` without its
 * `#`, when one is given.
 */
export const printViewUrl = (
  href: string,
  origin: string,
  messageId?: string | null
): string | undefined => {
  const url = URL.parse(href);
  const ids = url?.searchParams.getAll("permmsgid") ?? [];

  // Starting with the origin, a URL has its scheme and host, and no
  // credentials before the host. An opaque origin, "null", starts none.
  return url?.href.startsWith(`${origin}/`) &&
    PRINT_VIEW_PATH.test(url.pathname) &&
    url.searchParams.getAll("view").join(",") === "lg" &&
    ids.length === 1 &&
    ids[0] &&
    (messageId === undefined || messageId === `#${ids[0]}`)
    ? url.href
    : undefined;
};

/** A navigation of a frame in a tab's page, as main is told of it. */
export interface FrameNavigation {
  /** The frame's name, which the page gives it. */
  name: string;
  /** The frame's own, for as long as it lasts. */
  frameId: number;
  url: string;
  /** Asked for by the frame itself, as a click on a link in it is. */
  byFrame: boolean;
  redirect: boolean;
}

const LINK_SCHEMES = new Set(["http:", "https:", "mailto:"]);

const isLink = (url: string) =>
  LINK_SCHEMES.has(URL.parse(url)?.protocol ?? "");

/** The longest link of a clipped message's that main opens. */
export const CLIPPED_LINK_MAX = 8192;

/**
 * What the Gmail page sent as a link clicked in a clipped message's frame,
 * when it is one: a URL no longer than `CLIPPED_LINK_MAX` whose scheme is
 * one a link leaves Meru by. It is the URL as parsed, so what opens is what
 * was checked.
 */
export const clippedLink = (payload: unknown): string | undefined => {
  if (typeof payload !== "string" || payload.length > CLIPPED_LINK_MAX) {
    return undefined;
  }

  const url = URL.parse(payload);

  return url && LINK_SCHEMES.has(url.protocol) ? url.href : undefined;
};

/**
 * Answers each navigation of a frame in one tab's page. One of Meru's frames
 * for a clipped message goes once, to a print view on the page's origin, and
 * never again, redirects included. A refused navigation it asked for itself
 * is a click on one of the message's links that the preload's own listener
 * missed, answered `link`, for the default browser, when its scheme is one a
 * link leaves Meru by. Any other frame goes anywhere.
 */
export const createClippedFrameGuard = () => {
  const navigated = new Set<number>();

  return (
    { name, frameId, url, byFrame, redirect }: FrameNavigation,
    pageUrl: string
  ): "allow" | "deny" | "link" => {
    if (!name.startsWith(CLIPPED_FRAME_NAME)) {
      return "allow";
    }

    if (redirect) {
      return "deny";
    }

    const first = !navigated.has(frameId);

    navigated.add(frameId);

    if (first && printViewUrl(url, URL.parse(pageUrl)?.origin ?? "")) {
      return "allow";
    }

    return byFrame && isLink(url) ? "link" : "deny";
  };
};
