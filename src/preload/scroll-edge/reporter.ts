import { throttle } from "es-toolkit";

import { PAGE_AT_BOTH_EDGES, resolveScrollEdge } from "#core/scroll-edge.ts";
import type { ScrollEdge, ScrollLink } from "#core/scroll-edge.ts";

/** At most one reading this often, the last of a burst always read. */
export const SCROLL_EDGE_INTERVAL = 100;

/**
 * Tells `send` whether the page under the pointer can still scroll left and
 * right, each time that changes, and once at the start, at both edges, so
 * what main held about the last document goes. The pointer is wherever a
 * pointer or wheel event last put it; entering a frame is the last this
 * document hears of it.
 */
export const reportScrollEdges = ({
  events,
  chainAt,
  send,
}: {
  events: EventTarget;
  /** The element at that point in the viewport and its ancestors, up to the root. */
  chainAt: (x: number, y: number) => ScrollLink[];
  send: (edge: ScrollEdge) => void;
}) => {
  let pointer: { x: number; y: number } | undefined;
  let last = PAGE_AT_BOTH_EDGES;

  send(last);

  const update = throttle(() => {
    if (!pointer) {
      return;
    }

    const next = resolveScrollEdge(chainAt(pointer.x, pointer.y));

    if (
      next.canScrollLeft !== last.canScrollLeft ||
      next.canScrollRight !== last.canScrollRight
    ) {
      last = next;
      send(next);
    }
  }, SCROLL_EDGE_INTERVAL);

  const moved = (event: Event) => {
    const { clientX, clientY } = event as Partial<MouseEvent>;

    // A page can dispatch a bare event of these types, which has no point.
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) {
      return;
    }

    pointer = { x: clientX as number, y: clientY as number };
    update();
  };

  events.addEventListener("pointermove", moved, { passive: true });
  events.addEventListener("pointerover", moved, {
    capture: true,
    passive: true,
  });
  // Scrolling is often the first a fresh page hears of the pointer.
  events.addEventListener("wheel", moved, { capture: true, passive: true });
  events.addEventListener("scroll", update, { capture: true, passive: true });
};
