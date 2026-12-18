import { describe, expect, it } from "vitest";

import { PAGE_AT_BOTH_EDGES, resolveScrollEdge } from "./scroll-edge.ts";
import type { ScrollLink } from "./scroll-edge.ts";

/** A scroller 300px wide over 1000px of content, scrolled to `scrollLeft`. */
const scroller = (
  scrollLeft: number,
  link: Partial<ScrollLink> = {}
): ScrollLink => ({
  kind: "element",
  overflowX: "auto",
  overscrollBehaviorX: "auto",
  rtl: false,
  scrollLeft,
  scrollWidth: 1000,
  clientWidth: 300,
  ...link,
});

/** An element that holds nothing wider than itself. */
const plain = (link: Partial<ScrollLink> = {}): ScrollLink =>
  scroller(0, {
    overflowX: "visible",
    scrollWidth: 300,
    ...link,
  });

/** The body and root of a page no wider than the window. */
const narrowPage = (
  root: Partial<ScrollLink> = {},
  body: Partial<ScrollLink> = {}
): ScrollLink[] => [
  plain({ kind: "body", ...body }),
  plain({ kind: "root", ...root }),
];

const BOTH = { canScrollLeft: true, canScrollRight: true };
const LEFT = { canScrollLeft: true, canScrollRight: false };
const RIGHT = { canScrollLeft: false, canScrollRight: true };

describe(resolveScrollEdge, () => {
  it("reads a left-to-right scroller at its start, middle and end", () => {
    expect(resolveScrollEdge([scroller(0), ...narrowPage()])).toStrictEqual(
      RIGHT
    );
    expect(resolveScrollEdge([scroller(350), ...narrowPage()])).toStrictEqual(
      BOTH
    );
    expect(resolveScrollEdge([scroller(700), ...narrowPage()])).toStrictEqual(
      LEFT
    );
  });

  it("reads a right-to-left scroller, whose offset runs from 0 at its right end to negative", () => {
    expect(
      resolveScrollEdge([scroller(0, { rtl: true }), ...narrowPage()])
    ).toStrictEqual(LEFT);
    expect(
      resolveScrollEdge([scroller(-350, { rtl: true }), ...narrowPage()])
    ).toStrictEqual(BOTH);
    expect(
      resolveScrollEdge([scroller(-700, { rtl: true }), ...narrowPage()])
    ).toStrictEqual(RIGHT);
  });

  it("counts an offset under a pixel from an end as at it", () => {
    expect(resolveScrollEdge([scroller(0.5)])).toStrictEqual(RIGHT);
    expect(resolveScrollEdge([scroller(699.5)])).toStrictEqual(LEFT);
    expect(resolveScrollEdge([scroller(-0.5, { rtl: true })])).toStrictEqual(
      LEFT
    );
    expect(resolveScrollEdge([scroller(-699.5, { rtl: true })])).toStrictEqual(
      RIGHT
    );
  });

  it("never counts a clipped or visible overflow as a scroller, as Gmail's truncated rows are", () => {
    for (const overflowX of ["hidden", "clip", "visible"]) {
      expect(
        resolveScrollEdge([scroller(350, { overflowX }), ...narrowPage()])
      ).toStrictEqual(PAGE_AT_BOTH_EDGES);
    }

    for (const overflowX of ["scroll", "overlay"]) {
      expect(
        resolveScrollEdge([scroller(350, { overflowX }), ...narrowPage()])
      ).toStrictEqual(BOTH);
    }
  });

  it("scrolls the viewport with the root's metrics unless its overflow clips", () => {
    const wide = { scrollLeft: 100, scrollWidth: 1000, clientWidth: 300 };

    expect(
      resolveScrollEdge(narrowPage({ overflowX: "visible", ...wide }))
    ).toStrictEqual(BOTH);
    expect(
      resolveScrollEdge(narrowPage({ overflowX: "auto", ...wide }))
    ).toStrictEqual(BOTH);
    expect(
      resolveScrollEdge(narrowPage({ overflowX: "hidden", ...wide }))
    ).toStrictEqual(PAGE_AT_BOTH_EDGES);
    expect(
      resolveScrollEdge(narrowPage({ overflowX: "clip", ...wide }))
    ).toStrictEqual(PAGE_AT_BOTH_EDGES);
  });

  it("takes the body's overflow for the viewport's when the root's is visible, and the body's own then counts as visible", () => {
    const wideRoot = {
      overflowX: "visible",
      scrollLeft: 100,
      scrollWidth: 1000,
      clientWidth: 300,
    };
    const scrolledBody = scroller(100, { kind: "body", overflowX: "auto" });

    expect(
      resolveScrollEdge(narrowPage(wideRoot, { overflowX: "hidden" }))
    ).toStrictEqual(PAGE_AT_BOTH_EDGES);
    expect(
      resolveScrollEdge([scrolledBody, plain({ kind: "root" })])
    ).toStrictEqual(PAGE_AT_BOTH_EDGES);
    expect(
      resolveScrollEdge([
        scrolledBody,
        plain({ kind: "root", overflowX: "hidden" }),
      ])
    ).toStrictEqual(BOTH);
  });

  it("reads the viewport right to left when the body is", () => {
    const root = {
      overflowX: "visible",
      scrollLeft: 0,
      scrollWidth: 1000,
      clientWidth: 300,
    };

    expect(resolveScrollEdge(narrowPage(root, { rtl: true }))).toStrictEqual(
      LEFT
    );
    expect(resolveScrollEdge(narrowPage(root))).toStrictEqual(RIGHT);
  });

  it("lets a scroller that keeps its overscroll claim both ways, wherever it is scrolled", () => {
    for (const overscrollBehaviorX of ["contain", "none"]) {
      expect(
        resolveScrollEdge([
          scroller(0, { overscrollBehaviorX, scrollWidth: 300 }),
          ...narrowPage(),
        ])
      ).toStrictEqual(BOTH);
    }

    expect(
      resolveScrollEdge(narrowPage({ overscrollBehaviorX: "none" }))
    ).toStrictEqual(BOTH);
  });

  it("ignores the overscroll of what does not scroll", () => {
    expect(
      resolveScrollEdge([
        scroller(0, { overflowX: "hidden", overscrollBehaviorX: "contain" }),
        ...narrowPage(),
      ])
    ).toStrictEqual(PAGE_AT_BOTH_EDGES);
  });

  it("adds up nested scrollers, each telling its own way", () => {
    expect(
      resolveScrollEdge([scroller(0), scroller(700), ...narrowPage()])
    ).toStrictEqual(BOTH);
    expect(
      resolveScrollEdge([scroller(700), scroller(700), ...narrowPage()])
    ).toStrictEqual(LEFT);
  });

  it("finds nothing to scroll in an empty chain", () => {
    expect(resolveScrollEdge([])).toStrictEqual(PAGE_AT_BOTH_EDGES);
  });
});
