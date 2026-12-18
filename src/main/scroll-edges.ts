import { PAGE_CHANNELS, SCROLL_EDGE_SCHEMA } from "#contract/page.ts";
import type { ScrollEdge } from "#contract/page.ts";
import type { Log } from "#core/log.ts";
import { PAGE_AT_BOTH_EDGES } from "#core/scroll-edge.ts";
import type { Ipc } from "#platform/ipc.ts";

import { senderFields } from "./senders.ts";
import type { SenderRegistry } from "./senders.ts";

/**
 * The last scroll edge each tab's page reported, from the main frame of its
 * view alone: a pop-up or a compose window shares the session and so the
 * preload, but no swipe asks about its page. A page gone is forgotten.
 */
export const createScrollEdges = ({
  ipc,
  senders,
  log,
}: {
  ipc: Pick<Ipc, "on">;
  senders: Pick<SenderRegistry, "identify" | "onDropped">;
  log: Log;
}) => {
  const edges = new Map<number, ScrollEdge>();

  ipc.on(PAGE_CHANNELS.scrollEdge, (sender, payload) => {
    if (
      senders.identify(sender.webContentsId)?.role !== "content-view" ||
      !sender.isMainFrame
    ) {
      return;
    }

    const parsed = SCROLL_EDGE_SCHEMA.safeParse(payload);

    if (!parsed.success) {
      log("scroll-edge-refused", {
        ...senderFields(sender),
        reason: "payload",
      });

      return;
    }

    edges.set(sender.webContentsId, parsed.data);
  });

  senders.onDropped((webContentsId) => {
    edges.delete(webContentsId);
  });

  return {
    /** The page's last report; one that has said nothing is at both edges. */
    of: (webContentsId: number): ScrollEdge =>
      edges.get(webContentsId) ?? PAGE_AT_BOTH_EDGES,
  };
};

export type ScrollEdges = ReturnType<typeof createScrollEdges>;
