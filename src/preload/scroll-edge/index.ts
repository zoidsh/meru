import { ipcRenderer } from "electron";

import { PAGE_CHANNELS } from "#contract/page-channels.ts";
import type { ScrollLink } from "#core/scroll-edge.ts";

import { reportScrollEdges } from "./reporter.ts";

const chainAt = (x: number, y: number) => {
  const chain: ScrollLink[] = [];
  const root = document.documentElement;
  const viewport = document.scrollingElement ?? root;

  for (
    let element = document.elementFromPoint(x, y);
    element;
    element = element.parentElement
  ) {
    const style = getComputedStyle(element);
    let kind: ScrollLink["kind"] = "element";

    if (element === root) {
      kind = "root";
    } else if (element === document.body) {
      kind = "body";
    }

    const metrics = kind === "root" ? viewport : element;

    chain.push({
      kind,
      overflowX: style.overflowX,
      overscrollBehaviorX: style.overscrollBehaviorX,
      rtl: style.direction === "rtl",
      scrollLeft: metrics.scrollLeft,
      scrollWidth: metrics.scrollWidth,
      clientWidth: metrics.clientWidth,
    });
  }

  return chain;
};

// Main takes it from a tab's main frame alone.
if (process.isMainFrame) {
  reportScrollEdges({
    events: window,
    chainAt,
    send: (edge) => {
      ipcRenderer.send(PAGE_CHANNELS.scrollEdge, edge);
    },
  });
}
