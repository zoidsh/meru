/** The most characters the pill shows; a longer URL is cut here. */
export const HOVERED_LINK_MAX_LENGTH = 96;

/** What the pill shows, in two parts: the start is the last to be cut. */
export interface HoveredLinkPill {
  /** The scheme and host, whole but for a host past the pill's length. */
  origin: string;
  /** The path, query and fragment, or the whole of a URL with no host. */
  rest: string;
}

const withoutFragment = (url: string) => url.split("#", 1)[0];

const cutMiddle = (text: string, length: number) => {
  const characters = [...text];

  if (characters.length <= length) {
    return text;
  }

  const kept = Math.max(length - 1, 0);
  const head = Math.ceil(kept / 2);
  const tail = kept - head;

  return `${characters.slice(0, head).join("")}…${tail > 0 ? characters.slice(-tail).join("") : ""}`;
};

/** Keeps a host's end, where the name it is registered under is. */
const cutStart = (text: string, length: number) => {
  const characters = [...text];

  return characters.length <= length
    ? text
    : `…${characters.slice(1 - length).join("")}`;
};

/**
 * What the pill shows for a link Chromium reports under the pointer in a page
 * at `pageUrl`, or `undefined` for none: the pointer is on no link, the link
 * runs script, or it only moves within the page, as Gmail's own `#inbox` and
 * the like do.
 *
 * The host is what says where a link really goes, so it is never cut for the
 * path's sake, and a user name and password before it, which can pose as
 * another host (`https://google.com@evil.example/`), are left out.
 */
export const hoveredLinkText = (
  pageUrl: string,
  targetUrl: string
): HoveredLinkPill | undefined => {
  if (
    targetUrl === "" ||
    /^\s*javascript:/iu.test(targetUrl) ||
    withoutFragment(targetUrl) === withoutFragment(pageUrl)
  ) {
    return undefined;
  }

  const url = URL.parse(targetUrl);

  // Nothing to keep whole in `mailto:`, `tel:` or `data:`.
  if (!url || url.host === "") {
    return {
      origin: "",
      rest: cutMiddle(targetUrl, HOVERED_LINK_MAX_LENGTH),
    };
  }

  const scheme = `${url.protocol}//`;
  // Two characters stay for the path, "/…", however long the host.
  const origin = `${scheme}${cutStart(url.host, HOVERED_LINK_MAX_LENGTH - scheme.length - 2)}`;

  return {
    origin,
    rest: cutMiddle(
      `${url.pathname}${url.search}${url.hash}`,
      HOVERED_LINK_MAX_LENGTH - [...origin].length
    ),
  };
};

// Runs in the page's top document, in a world of Meru's own, so the page's
// scripts never see its variables. Gmail enforces Trusted Types and a Content
// Security Policy: text goes in through `textContent` alone and styles through
// the CSSOM and a constructed sheet, neither of which they block. The host's
// own declarations are inline and important so no rule of the page's can
// reach it; inside the shadow root the page's rules do not apply. The page's
// `prefers-color-scheme` is Meru's theme, which main sets for every page.
// Narrower than its text, the pill cuts the rest to nothing before the
// origin, which then ends in an ellipsis rather than being clipped unseen.
const DRAW = `(pill) => {
  const key = Symbol.for("meru.hoveredLink");
  let drawn = globalThis[key];

  if (!drawn?.host.isConnected) {
    if (pill === null) {
      return;
    }

    const host = document.createElement("meru-hovered-link");

    for (const [name, value] of [
      ["all", "initial"],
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
      @media (prefers-color-scheme: dark) {
        div {
          border-color: #5f6368;
          background: #303134;
          color: #e8eaed;
        }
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
    drawn.box.setAttribute("data-shown", "");
  }
}`;

/**
 * The script that shows `pill` at the bottom left of the page, or hides it
 * when `undefined`. The pill is passed as JSON, never spliced into the code.
 */
export const hoveredLinkScript = (pill: HoveredLinkPill | undefined) =>
  `(${DRAW})(${JSON.stringify(pill ?? null)})`;
