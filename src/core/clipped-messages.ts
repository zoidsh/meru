/** The start of the name of each frame Meru adds for a clipped message. */
export const CLIPPED_FRAME_NAME = "meru-clipped-";

/**
 * No scripts, forms or top navigation. Pop-ups only so that a click on one
 * of the message's links, which Gmail's print view all opens in a new
 * window, reaches the view's window-open handler and leaves through the link
 * path; with scripts off nothing can open one but a person's click, and a
 * window it opens keeps the sandbox.
 */
export const CLIPPED_FRAME_SANDBOX = "allow-same-origin allow-popups";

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
 * Written tight, since the Gmail preload carries it.
 */
export const PRINT_VIEW_CSS = `.bodycontainer>:not(.maincontent),.maincontent>:not(.message),${PRINT_VIEW_MESSAGE}>tbody>tr:not(:last-child){display:none!important}body{margin:0!important}`;

const PRINT_VIEW_PATH = /^\/mail\/u\/\d{1,2}\/$/u;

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

/**
 * Whether a frame of a page at `pageUrl` may go to `url`: one of Meru's
 * frames for a clipped message only to a print view on the page's origin,
 * any other frame anywhere.
 */
export const allowsFrameNavigation = (
  frameName: string,
  url: string,
  pageUrl: string
) =>
  !frameName.startsWith(CLIPPED_FRAME_NAME) ||
  printViewUrl(url, URL.parse(pageUrl)?.origin ?? "") !== undefined;
