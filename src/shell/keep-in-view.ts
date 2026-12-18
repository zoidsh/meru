import { clamp } from "es-toolkit";

/**
 * Along either axis, `margin` or as much of it as the room beside the tab
 * leaves on each side, so a tab the margins would not fit beside still
 * shows whole, or fills a scroller narrower than itself.
 */
const roomFor = (margin: number, room: number, size: number) =>
  clamp((room - size) / 2, 0, margin);

/**
 * Scrolls just far enough to show the tab whole and `margin` clear of each
 * edge, along either axis. Toward either end the scroll stops where it can,
 * and there that side is no longer clipped.
 */
const scrollIntoScroller = (
  tab: HTMLElement,
  scroller: HTMLElement,
  margin: number
) => {
  const outer = scroller.getBoundingClientRect();
  const inner = tab.getBoundingClientRect();
  const across = roomFor(margin, outer.width, inner.width);
  const down = roomFor(margin, outer.height, inner.height);

  if (inner.left < outer.left + across) {
    scroller.scrollLeft -= outer.left + across - inner.left;
  } else if (inner.right > outer.right - across) {
    scroller.scrollLeft += inner.right - (outer.right - across);
  }

  if (inner.top < outer.top + down) {
    scroller.scrollTop -= outer.top + down - inner.top;
  } else if (inner.bottom > outer.bottom - down) {
    scroller.scrollTop += inner.bottom - (outer.bottom - down);
  }
};

/**
 * The selected tab's ref: keeps it in view, `margin` clear of the edges of
 * the element it scrolls in, when it becomes selected and whenever that
 * element changes size, or with `followTabs` any tab in it or added to it,
 * as a mark that appears on another tab pushes this one along. Made once per margin, outside
 * a render, since a new ref each render would run again.
 */
export const keepInViewBy =
  (margin: number, followTabs = false) =>
  (tab: HTMLElement | null) => {
    const scroller = tab?.closest<HTMLElement>(
      "[data-tab-scroller], [data-slot=scroll-area-viewport]"
    );

    if (!tab || !scroller) {
      return;
    }

    const observer = new ResizeObserver(() => {
      scrollIntoScroller(tab, scroller, margin);
    });

    // Observing reports the current size at once, which scrolls it into view.
    observer.observe(scroller);

    // A tab added later, as a profile is, is followed too; observing it
    // reports its size at once, which counts the push it gives.
    const added = new MutationObserver((records) => {
      for (const node of records.flatMap((record) => [...record.addedNodes])) {
        if (node instanceof Element) {
          observer.observe(node);
        }
      }
    });

    if (followTabs) {
      for (const each of scroller.children) {
        observer.observe(each);
      }

      added.observe(scroller, { childList: true });
    }

    return () => {
      observer.disconnect();
      added.disconnect();
    };
  };

export const keepInView = keepInViewBy(0);
