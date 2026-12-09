import { shownLink } from "./shown-link.ts";
import type { ShownLink } from "./shown-link.ts";

/** The most characters the pill shows; a longer URL is cut here. */
export const HOVERED_LINK_MAX_LENGTH = 96;

const withoutFragment = (url: string) => url.split("#", 1)[0];

/**
 * What the pill shows for a link Chromium reports under the pointer in a page
 * at `pageUrl`, or `undefined` for none: the pointer is on no link, the link
 * runs script, or it only moves within the page, as Gmail's own `#inbox` and
 * the like do.
 */
export const hoveredLinkText = (
  pageUrl: string,
  targetUrl: string
): ShownLink | undefined =>
  targetUrl === "" ||
  /^\s*javascript:/iu.test(targetUrl) ||
  withoutFragment(targetUrl) === withoutFragment(pageUrl)
    ? undefined
    : shownLink(targetUrl, HOVERED_LINK_MAX_LENGTH);

// Runs in the page's top document, in a world of Meru's own, so the page's
// scripts never see its variables. Gmail enforces Trusted Types and a Content
// Security Policy: text goes in through `textContent` alone and styles through
// the CSSOM and a constructed sheet, neither of which they block. The host's
// own declarations are inline and important so no rule of the page's can
// reach it; inside the shadow root the page's rules do not apply. Main says
// whether Meru is dark rather than the page's `prefers-color-scheme`, which
// main emulates dark on Gmail's page while its emails are shown dark.
// Narrower than its text, the pill cuts the rest to nothing before the
// origin, which then ends in an ellipsis rather than being clipped unseen.
const DRAW = `(pill, dark) => {
  const key = Symbol.for("meru.hoveredLink");
  let drawn = globalThis[key];

  if (!drawn?.host.isConnected) {
    if (pill === null) {
      return;
    }

    const host = document.createElement("meru-hovered-link");

    for (const [name, value] of [
      ["all", "initial"],
      // Out of the auto dark main turns on for Gmail's page, which would
      // paint the light pill dark; its own colours follow Meru's theme.
      ["color-scheme", "only light"],
      ["display", "block"],
      ["position", "fixed"],
      ["left", "0"],
      ["bottom", "0"],
      ["max-width", "50%"],
      ["z-index", "2147483647"],
      ["pointer-events", "none"],
    ]) {
      host.style.setProperty(name, value, "important");
    }

    host.setAttribute("aria-hidden", "true");

    const sheet = new CSSStyleSheet();

    sheet.replaceSync(\`
      div {
        box-sizing: border-box;
        display: flex;
        max-width: 100%;
        padding: 3px 8px;
        border: 1px solid #dadce0;
        border-width: 1px 1px 0 0;
        border-radius: 0 4px 0 0;
        background: #f8f9fa;
        color: #3c4043;
        font: 12px/16px system-ui, sans-serif;
        direction: ltr;
        unicode-bidi: isolate;
        white-space: nowrap;
        overflow: hidden;
        opacity: 0;
        visibility: hidden;
        transition: opacity 120ms, visibility 0s 120ms;
      }
      span {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      span:first-child {
        flex: none;
        max-width: 100%;
      }
      div[data-shown] {
        opacity: 1;
        visibility: visible;
        transition: opacity 120ms;
      }
      div[data-dark] {
        border-color: #5f6368;
        background: #303134;
        color: #e8eaed;
      }
      @media (prefers-reduced-motion: reduce) {
        div, div[data-shown] {
          transition: none;
        }
      }
    \`);

    const root = host.attachShadow({ mode: "open" });

    root.adoptedStyleSheets = [sheet];

    const box = document.createElement("div");
    const origin = document.createElement("span");
    const rest = document.createElement("span");

    box.append(origin, rest);
    root.append(box);
    document.documentElement.append(host);
    drawn = { host, box, origin, rest };
    globalThis[key] = drawn;
  }

  if (pill === null) {
    drawn.box.removeAttribute("data-shown");
  } else {
    drawn.origin.textContent = pill.origin;
    drawn.rest.textContent = pill.rest;
    drawn.box.toggleAttribute("data-dark", dark);
    drawn.box.setAttribute("data-shown", "");
  }
}`;

/**
 * The script that shows `pill` at the bottom left of the page, in Meru's dark
 * colours when `dark`, or hides it when `undefined`. The pill is passed as
 * JSON, never spliced into the code.
 */
export const hoveredLinkScript = (pill: ShownLink | undefined, dark: boolean) =>
  `(${DRAW})(${JSON.stringify(pill ?? null)}, ${JSON.stringify(dark)})`;
