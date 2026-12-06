import { describe, expect, it } from "vitest";

import type { Overlay } from "#core/overlay.ts";

import { closeCovering } from "./closed-tabs.ts";

/** What closing leaves open over the page, and whether Downloads was told to close. */
const afterClosing = (open: Overlay | undefined) => {
  let current = open;
  let downloadsClosed = false;

  closeCovering(
    {
      current: () => current,
      close: () => {
        current = undefined;
      },
    },
    {
      setOpen: (next) => {
        downloadsClosed = !next;

        return Promise.resolve();
      },
    }
  );

  return { open: current?.kind, downloadsClosed };
};

describe(closeCovering, () => {
  it("closes a card over the page a reopened tab goes under, the chosen-apps launcher included, and leaves a toast, the find bar and a question", () => {
    expect(
      (
        [
          { kind: "inbox" },
          { kind: "open-app", profileId: "a" },
          { kind: "titlebar-apps", profileId: "a", apps: ["drive"] },
          { kind: "saved-searches", profileId: "a" },
          { kind: "downloads" },
          { kind: "toast", message: "no-room" },
          { kind: "find", profileId: "a", tabId: "gmail" },
          { kind: "profile-question", profileIds: ["a", "b"] },
        ] satisfies Overlay[]
      ).map(afterClosing)
    ).toStrictEqual([
      { open: undefined, downloadsClosed: false },
      { open: undefined, downloadsClosed: false },
      { open: undefined, downloadsClosed: false },
      { open: undefined, downloadsClosed: false },
      { open: "downloads", downloadsClosed: true },
      { open: "toast", downloadsClosed: false },
      { open: "find", downloadsClosed: false },
      { open: "profile-question", downloadsClosed: false },
    ]);
  });
});
