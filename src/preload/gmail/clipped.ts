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
import { BODY, MESSAGE } from "#core/gmail-views.ts";

import { hookMatches } from "./health.ts";
import { pageHook } from "./hooks.ts";

const FRAMES = `iframe[name^="${CLIPPED_FRAME_NAME}"]`;

// A refused redirect leaves the frame with no load at all; the suite's build
// gives up on it sooner, so its test of one waits less.
const TIMEOUT_MS = MERU_E2E_BUILD ? 5000 : CLIPPED_FRAME_TIMEOUT_MS;

/** Electron's `webFrame`, which styles a frame of the page by its name. */
export interface FrameStyler {
  findFrameByName: (
    name: string
  ) => { insertCSS: (css: string) => unknown } | null;
}

/**
 * What the Gmail page's check calls with the switch: it frames each clipped
 * body the page shows that has no frame yet, or, off, takes every frame
 * away, which shows each body as Gmail left it. A body whose frame failed
 * keeps Gmail's link from then on. A click or middle click on a link in a
 * frame is `openLink`'s, never the frame's. Each frame is named by
 * `title`, when it gives one.
 */
export const clippedLoader = (
  styler: FrameStyler,
  openLink: (href: string) => void,
  title: () => string | undefined
) => {
  const failed = new WeakSet<Element>();
  let made = 0;

  // A middle click fires `auxclick` and no `click`; any other button's is
  // left to the frame.
  const follow = (event: MouseEvent) => {
    // `:any-link` is `a[href]` and `area[href]`, shorter, and an SVG link,
    // whose `href` is an object that main would refuse.
    const href = (event.target as Element).closest?.<HTMLAnchorElement>(
      ":any-link"
    )?.href;

    if (event.button < 2 && typeof href === "string") {
      event.preventDefault();
      openLink(href);
    }
  };

  /**
   * Frames one clipped body on Gmail's print view of its message, just
   * before it. The frame is drawn with no height until its message shows: on
   * Gmail's origin still, a print view, its header hidden and sized to it.
   * Only then is it marked, which hides the body by the feature's
   * stylesheet; any failure, at any load, or a load that never comes takes
   * the frame away and leaves the body be.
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
    const name = title();

    if (name) {
      // An iframe's accessible name, which draws no tooltip over its document.
      frame.title = name;
    }

    made += 1;
    frame.name = `${CLIPPED_FRAME_NAME}${made}`;
    frame.setAttribute("sandbox", CLIPPED_FRAME_SANDBOX);
    // Clear, with the print view's own white cleared too, so the body's card
    // shows through: under auto dark a white of the frame's would land on
    // mail's own dark rather than the card's shade.
    frame.style.cssText =
      "display:block;width:100%;height:0;border:0;background:transparent";
    frame.addEventListener("load", () => {
      clearTimeout(timer);

      // Null for a document off Gmail's origin, such as an error page.
      const shown = frame.contentDocument;
      const own = styler.findFrameByName(frame.name);

      if (
        !shown ||
        !own ||
        !printViewUrl(shown.URL, location.origin) ||
        !shown.querySelector(PRINT_VIEW_MESSAGE)
      ) {
        fail();

        return;
      }

      shown.addEventListener("click", follow);
      shown.addEventListener("auxclick", follow);
      // A click the listener misses, `<base>` included, then navigates the
      // frame, which main refuses and sends to the default browser.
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

  return (on: boolean) => {
    if (!on) {
      for (const frame of document.querySelectorAll(FRAMES)) {
        frame.remove();
      }

      return;
    }

    const clipped = pageHook("clipped");

    if (!clipped) {
      return;
    }

    for (const link of hookMatches(clipped)) {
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
};
