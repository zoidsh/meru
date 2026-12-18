/** Whether the page under the pointer can still scroll each way sideways. */
export interface ScrollEdge {
  canScrollLeft: boolean;
  canScrollRight: boolean;
}

/** What a page that has said nothing yet, or cannot scroll sideways, counts as. */
export const PAGE_AT_BOTH_EDGES: ScrollEdge = {
  canScrollLeft: false,
  canScrollRight: false,
};

const CLAIMED: ScrollEdge = { canScrollLeft: true, canScrollRight: true };

/**
 * One element from the one under the pointer up to the root, as its computed
 * style and scroll metrics have it. The root's metrics are the document's
 * scrolling element's, since the viewport scrolls with them.
 */
export interface ScrollLink {
  kind: "element" | "body" | "root";
  overflowX: string;
  overscrollBehaviorX: string;
  rtl: boolean;
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}

const SCROLLS = new Set(["auto", "scroll", "overlay"]);

const CLIPS = new Set(["hidden", "clip"]);

const CLAIMS = new Set(["contain", "none"]);

/** A scroll offset this close to an end is at it, sub-pixel layout aside. */
const SLACK = 1;

const edgeOf = ({
  rtl,
  scrollLeft,
  scrollWidth,
  clientWidth,
}: Pick<
  ScrollLink,
  "rtl" | "scrollLeft" | "scrollWidth" | "clientWidth"
>): ScrollEdge => {
  const range = scrollWidth - clientWidth;

  // Right to left, `scrollLeft` is 0 at the right end and goes negative.
  return rtl
    ? {
        canScrollLeft: -scrollLeft < range - SLACK,
        canScrollRight: scrollLeft < -SLACK,
      }
    : {
        canScrollLeft: scrollLeft > SLACK,
        canScrollRight: range - scrollLeft > SLACK,
      };
};

/**
 * Whether the page can scroll left or right under the pointer, over `chain`,
 * the pointer's element and its ancestors up to the root: any scroller in
 * it that can scroll that way says so, and one whose `overscroll-behavior-x`
 * keeps the scroll to itself claims both ways. `hidden` and `clip` never
 * scroll for a swipe, nor does `visible`, but the viewport does unless it
 * is clipped. The root's overflow is the viewport's, unless it is `visible`,
 * when the body's is, as CSS propagates it, and the body is then `visible`.
 */
export const resolveScrollEdge = (chain: readonly ScrollLink[]): ScrollEdge => {
  const root = chain.find((link) => link.kind === "root");
  const body = chain.find((link) => link.kind === "body");
  const fromBody = root?.overflowX === "visible";
  let canScrollLeft = false;
  let canScrollRight = false;

  for (const link of chain) {
    let scrolls: boolean;
    let { rtl } = link;

    if (link.kind === "root") {
      scrolls = !CLIPS.has(
        fromBody ? (body?.overflowX ?? "visible") : link.overflowX
      );
      // The viewport takes its direction from the body, as CSS has it.
      rtl = body?.rtl ?? link.rtl;
    } else if (link.kind === "body" && fromBody) {
      scrolls = false;
    } else {
      scrolls = SCROLLS.has(link.overflowX);
    }

    if (!scrolls) {
      continue;
    }

    if (CLAIMS.has(link.overscrollBehaviorX)) {
      return CLAIMED;
    }

    const edge = edgeOf({ ...link, rtl });

    canScrollLeft ||= edge.canScrollLeft;
    canScrollRight ||= edge.canScrollRight;

    if (canScrollLeft && canScrollRight) {
      break;
    }
  }

  return { canScrollLeft, canScrollRight };
};
