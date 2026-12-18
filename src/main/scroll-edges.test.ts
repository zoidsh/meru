import { describe, expect, it } from "vitest";

import { PAGE_CHANNELS } from "#contract/page.ts";
import { recordedLog } from "#core/log.fake.ts";
import { PAGE_AT_BOTH_EDGES } from "#core/scroll-edge.ts";
import type { Ipc, IpcSender } from "#platform/ipc.ts";

import { createScrollEdges } from "./scroll-edges.ts";
import { createSenderRegistry } from "./senders.ts";

const VIEW = 1;
const POPUP = 2;

const RIGHT = { canScrollLeft: false, canScrollRight: true };

const setup = () => {
  const listeners = new Map<
    string,
    (sender: IpcSender, payload: unknown) => void
  >();
  const ipc: Pick<Ipc, "on"> = {
    on: (channel, listener) => {
      listeners.set(channel, listener);
    },
  };
  const senders = createSenderRegistry();
  const dropView = senders.register(VIEW, {
    role: "content-view",
    profileId: "p",
    tabId: "t",
  });

  senders.register(POPUP, {
    role: "child-window",
    profileId: "p",
    tabId: "t",
  });

  const { log, lines } = recordedLog();
  const edges = createScrollEdges({ ipc, senders, log });
  const report = (
    payload: unknown,
    sender: Partial<IpcSender> & Pick<IpcSender, "webContentsId">
  ) => {
    listeners.get(PAGE_CHANNELS.scrollEdge)?.(
      { isMainFrame: true, origin: "https://mail.google.com", ...sender },
      payload
    );
  };

  return { edges, report, dropView, lines };
};

describe(createScrollEdges, () => {
  it("counts a page that has said nothing as at both edges", () => {
    const { edges } = setup();

    expect(edges.of(VIEW)).toStrictEqual(PAGE_AT_BOTH_EDGES);
  });

  it("keeps a tab's page's last report until the page goes", () => {
    const { edges, report, dropView } = setup();

    report(RIGHT, { webContentsId: VIEW });

    expect(edges.of(VIEW)).toStrictEqual(RIGHT);

    report(PAGE_AT_BOTH_EDGES, { webContentsId: VIEW });

    expect(edges.of(VIEW)).toStrictEqual(PAGE_AT_BOTH_EDGES);

    report(RIGHT, { webContentsId: VIEW });
    dropView();

    expect(edges.of(VIEW)).toStrictEqual(PAGE_AT_BOTH_EDGES);
  });

  it("takes nothing from a frame within the page, a pop-up or a stranger", () => {
    const { edges, report, lines } = setup();

    report(RIGHT, { webContentsId: VIEW, isMainFrame: false });
    report(RIGHT, { webContentsId: POPUP });
    report(RIGHT, { webContentsId: 99 });

    expect(edges.of(VIEW)).toStrictEqual(PAGE_AT_BOTH_EDGES);
    expect(edges.of(POPUP)).toStrictEqual(PAGE_AT_BOTH_EDGES);
    expect(lines).toStrictEqual([]);
  });

  it("refuses a report of another shape, and says so", () => {
    const { edges, report, lines } = setup();

    report(
      { ...RIGHT, url: "https://mail.google.com/" },
      { webContentsId: VIEW }
    );
    report(
      { canScrollLeft: "yes", canScrollRight: true },
      { webContentsId: VIEW }
    );

    expect(edges.of(VIEW)).toStrictEqual(PAGE_AT_BOTH_EDGES);
    expect(lines).toStrictEqual([
      "scroll-edge-refused webContents=1 frame=main origin=mail.google.com reason=payload",
      "scroll-edge-refused webContents=1 frame=main origin=mail.google.com reason=payload",
    ]);
  });
});
