import path from "node:path";

import type { Log } from "#core/log.ts";
import type { Ipc } from "#platform/ipc.ts";
import type { Sessions } from "#platform/sessions.ts";

import { createScrollEdges } from "../scroll-edges.ts";
import type { SenderRegistry } from "../senders.ts";
import { exposeScrollEdgesToSuite } from "./test-build.ts";

/**
 * Where each tab's page can still scroll sideways, which the two-finger
 * swipe leaves to the page. Only macOS swipes so, so only its sessions get
 * the page's half, a session preload, which runs before a view's own and
 * leaves Gmail's and the Google apps' preloads as they are.
 */
export const wireScrollEdges = ({
  ipc,
  senders,
  sessions,
  isMacOS,
  log,
}: {
  ipc: Pick<Ipc, "on">;
  senders: Pick<SenderRegistry, "identify" | "onDropped">;
  sessions: Pick<Sessions, "addFramePreload">;
  isMacOS: boolean;
  log: Log;
}) => {
  const edges = createScrollEdges({ ipc, senders, log });
  const preload = path.join(import.meta.dirname, "preload-scroll-edge.cjs");

  exposeScrollEdgesToSuite(edges);

  return {
    ...edges,
    /** Readies a profile's session before its first page loads. */
    prepare: (partition: string) => {
      if (isMacOS) {
        sessions.addFramePreload(partition, preload);
      }
    },
  };
};
