import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ScrollEdge, ScrollLink } from "#core/scroll-edge.ts";

import { reportScrollEdges, SCROLL_EDGE_INTERVAL } from "./reporter.ts";

const AT_BOTH = { canScrollLeft: false, canScrollRight: false };
const RIGHT = { canScrollLeft: false, canScrollRight: true };
const BOTH = { canScrollLeft: true, canScrollRight: true };
const LEFT = { canScrollLeft: true, canScrollRight: false };

/**
 * A page of one 300px scroller over 1000px whose offset the test sets, and
 * which is under the pointer only at x below 500.
 */
const page = () => {
  const events = new EventTarget();
  const sent: ScrollEdge[] = [];
  const asked: { x: number; y: number }[] = [];
  let scrollLeft = 0;

  reportScrollEdges({
    events,
    chainAt: (x, y): ScrollLink[] => {
      asked.push({ x, y });

      return x < 500
        ? [
            {
              kind: "element",
              overflowX: "auto",
              overscrollBehaviorX: "auto",
              rtl: false,
              scrollLeft,
              scrollWidth: 1000,
              clientWidth: 300,
            },
          ]
        : [];
    },
    send: (edge) => {
      sent.push(edge);
    },
  });

  const fire = (type: string, at?: { x: number; y: number }) => {
    events.dispatchEvent(
      Object.assign(new Event(type), at && { clientX: at.x, clientY: at.y })
    );
  };

  return {
    sent,
    asked,
    fire,
    scrollTo: (offset: number) => {
      scrollLeft = offset;
      fire("scroll");
    },
  };
};

describe(reportScrollEdges, () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("says the page is at both edges as it starts, and reads nothing before it knows the pointer", () => {
    const { sent, asked, fire } = page();

    fire("scroll");
    vi.advanceTimersByTime(SCROLL_EDGE_INTERVAL);

    expect(sent).toStrictEqual([AT_BOTH]);
    expect(asked).toStrictEqual([]);
  });

  it("reads under the pointer wherever a pointer or wheel event puts it, and sends only a change", () => {
    const { sent, asked, fire } = page();

    fire("pointermove", { x: 10, y: 20 });

    expect(sent).toStrictEqual([AT_BOTH, RIGHT]);

    vi.advanceTimersByTime(SCROLL_EDGE_INTERVAL);
    fire("wheel", { x: 600, y: 20 });
    vi.advanceTimersByTime(SCROLL_EDGE_INTERVAL);
    fire("pointerover", { x: 30, y: 40 });
    vi.advanceTimersByTime(SCROLL_EDGE_INTERVAL);
    fire("pointermove", { x: 31, y: 40 });

    expect(asked).toStrictEqual([
      { x: 10, y: 20 },
      { x: 600, y: 20 },
      { x: 30, y: 40 },
      { x: 31, y: 40 },
    ]);
    expect(sent).toStrictEqual([AT_BOTH, RIGHT, AT_BOTH, RIGHT]);
  });

  it("ignores an event the page dispatched with no point, keeping the pointer where it was", () => {
    const { sent, asked, fire } = page();

    fire("pointermove", { x: 10, y: 20 });
    vi.advanceTimersByTime(SCROLL_EDGE_INTERVAL);
    fire("pointerover");
    fire("wheel", { x: Number.NaN, y: 20 });
    vi.advanceTimersByTime(SCROLL_EDGE_INTERVAL);
    fire("scroll");

    expect(asked).toStrictEqual([
      { x: 10, y: 20 },
      { x: 10, y: 20 },
    ]);
    expect(sent).toStrictEqual([AT_BOTH, RIGHT]);
  });

  it("reads at most once an interval, and always where a burst of scrolling came to rest", () => {
    const { sent, asked, fire, scrollTo } = page();

    fire("pointermove", { x: 10, y: 20 });
    scrollTo(100);
    scrollTo(400);
    scrollTo(700);

    expect(asked).toHaveLength(1);
    expect(sent).toStrictEqual([AT_BOTH, RIGHT]);

    vi.advanceTimersByTime(SCROLL_EDGE_INTERVAL);

    expect(asked).toHaveLength(2);
    expect(sent).toStrictEqual([AT_BOTH, RIGHT, LEFT]);

    scrollTo(350);
    vi.advanceTimersByTime(SCROLL_EDGE_INTERVAL);

    expect(sent).toStrictEqual([AT_BOTH, RIGHT, LEFT, BOTH]);
  });
});
