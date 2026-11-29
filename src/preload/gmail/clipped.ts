import { webFrame } from "electron";

import {
  CLIPPED_FRAME_MAX_HEIGHT,
  CLIPPED_FRAME_NAME,
  CLIPPED_FRAME_SANDBOX,
  CLIPPED_FRAME_SHOWN,
  CLIPPED_FRAME_TIMEOUT_MS,
  PRINT_VIEW_CSS,
  PRINT_VIEW_MESSAGE,
  printViewUrl,
} from "#core/clipped-messages.ts";
import { BODY, MESSAGE, findHook } from "#core/gmail-hooks.ts";

import { hookMatches } from "./health.ts";

const CLIPPED = findHook("clipped");

const FRAMES = `iframe[name^="${CLIPPED_FRAME_NAME}"]`;

// A refused redirect leaves the frame with no load at all; the suite's build
// gives up on it sooner, so its test of one waits less.
const TIMEOUT_MS = MERU_E2E_BUILD ? 5000 : CLIPPED_FRAME_TIMEOUT_MS;

/** Bodies whose frame failed, which keep Gmail's link from then on. */
const failed = new WeakSet<Element>();

let made = 0;

/**
 * Frames one clipped body on Gmail's print view of its message, just before
 * it. The frame is drawn with no height until its message shows: on Gmail's
 * origin still, a print view, its header hidden and sized to it. Only then is
 * it marked, which hides the body by the feature's stylesheet; any failure,
 * at any load, or a load that never comes takes the frame away and leaves the
 * body be.
 */
const frameBody = (body: Element, src: string) => {
  const frame = document.createElement("iframe");
  // A frame the switch or Gmail took away meanwhile did not fail.
  const fail = () => {
    if (frame.isConnected) {
      failed.add(body);
      frame.remove();
    }
  };
  const timer = setTimeout(fail, TIMEOUT_MS);

  made += 1;
  frame.name = `${CLIPPED_FRAME_NAME}${made}`;
  frame.setAttribute("sandbox", CLIPPED_FRAME_SANDBOX);
  // The print view draws on the canvas, light whatever Gmail's theme.
  frame.style.cssText =
    "display:block;width:100%;height:0;border:0;background:#fff";
  frame.addEventListener("load", () => {
    clearTimeout(timer);

    // Null for a document off Gmail's origin, such as an error page.
    const shown = frame.contentDocument;
    const own = webFrame.findFrameByName(frame.name);

    if (
      !shown ||
      !own ||
      !printViewUrl(shown.URL, location.origin) ||
      !shown.querySelector(PRINT_VIEW_MESSAGE)
    ) {
      fail();

      return;
    }

    // Each link, `<base>` included, then navigates the frame, which main
    // refuses and sends to the default browser.
    for (const each of shown.querySelectorAll("[target]")) {
      each.removeAttribute("target");
    }
    own.insertCSS(PRINT_VIEW_CSS);

    const root = shown.documentElement;
    const size = () => {
      frame.style.height = `${Math.min(root.scrollHeight, CLIPPED_FRAME_MAX_HEIGHT)}px`;
    };

    size();
    // The message's height follows the frame's width, and so Gmail's.
    new ResizeObserver(size).observe(root);
    frame.setAttribute(CLIPPED_FRAME_SHOWN, "");
  });
  frame.src = src;
  body.before(frame);
};

/**
 * Frames each clipped body the page shows that has no frame yet, or, off,
 * takes every frame away, which shows each body as Gmail left it.
 */
export const loadClipped = (on: boolean) => {
  if (!on) {
    for (const frame of document.querySelectorAll(FRAMES)) {
      frame.remove();
    }

    return;
  }

  for (const link of hookMatches(CLIPPED)) {
    const body = link.closest(BODY);
    const src = printViewUrl(
      // The anchor takes links alone; `href` is resolved against the page.
      (link as HTMLAnchorElement).href,
      location.origin,
      link.closest<HTMLElement>(MESSAGE)?.dataset.messageId ?? ""
    );

    if (
      body &&
      src &&
      !failed.has(body) &&
      !body.previousElementSibling?.matches(FRAMES)
    ) {
      frameBody(body, src);
    }
  }
};
