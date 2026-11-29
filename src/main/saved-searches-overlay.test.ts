import { describe, expect, it } from "vitest";

import { recordInto } from "#core/log.fake.ts";
import type { Overlay } from "#core/overlay.ts";
import { newProfile } from "#core/state.ts";
import type { State } from "#core/state.ts";

import { createSavedSearchesOverlay } from "./saved-searches-overlay.ts";

const two: State = {
  version: 1,
  profiles: [
    {
      ...newProfile("a", "Default"),
      savedSearches: [{ id: "s1", query: "is:unread" }],
    },
    {
      ...newProfile("b", "Work"),
      savedSearches: [{ id: "s2", query: "from:boss", label: "Boss" }],
    },
  ],
  selectedProfileId: "b",
};

const setup = (initial?: Overlay) => {
  let open = initial;
  const logs: string[] = [];
  const searches = createSavedSearchesOverlay({
    state: () => two,
    overlays: {
      open: (next) => {
        open = next;
      },
      close: () => {
        open = undefined;
      },
      current: () => open,
    },
    log: recordInto(logs),
  });

  return { searches, open: () => open, logs };
};

describe(createSavedSearchesOverlay, () => {
  it("opens over the selected profile in place of what is open, and closes only itself", () => {
    const inbox: Overlay = { kind: "inbox" };
    const { searches, open } = setup(inbox);

    searches.setOpen(false);
    const kept = open();

    searches.setOpen(true);
    const opened = open();
    const isOpen = searches.isOpen();

    searches.setOpen(false);

    expect([kept, opened, isOpen, open()]).toStrictEqual([
      inbox,
      { kind: "saved-searches", profileId: "b" },
      true,
      undefined,
    ]);
  });

  it("closes for a search it lists to run, and refuses another profile's or one while closed", () => {
    const { searches, open, logs } = setup();

    const whileClosed = searches.choose("s2");

    searches.setOpen(true);

    const otherProfile = searches.choose("s1");
    const stillOpen = searches.isOpen();
    const listed = searches.choose("s2");

    expect([
      whileClosed,
      otherProfile,
      stillOpen,
      listed,
      open(),
    ]).toStrictEqual([false, false, true, true, undefined]);
    expect(logs).toStrictEqual([
      "saved-search-refused reason=not-listed",
      "saved-search-refused reason=not-listed",
    ]);
  });
});
