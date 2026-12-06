import { describe, expect, it } from "vitest";

import type { ShellState } from "#contract/shell.ts";

import { sleepingSelectedTab } from "./sleeping.ts";

const tabs = (selectedAsleep: boolean): ShellState["tabs"] => ({
  profileId: "a",
  selectedTabId: "s",
  selectedAsleep,
  panes: null,
  handles: [],
  boxes: [],
  tabs: [
    {
      id: "o",
      app: "calendar",
      title: "",
      pinned: false,
      ownWindow: false,
      opensLinks: false,
      status: { kind: "unloaded" },
      bookmarked: null,
    },
    {
      id: "s",
      app: "gmail",
      title: "Inbox",
      pinned: true,
      ownWindow: false,
      opensLinks: false,
      status: { kind: "unloaded" },
      bookmarked: null,
    },
  ],
});

describe(sleepingSelectedTab, () => {
  it("is the selected tab while main says it was put to sleep, and nothing for one selected while unloaded", () => {
    expect([
      sleepingSelectedTab(tabs(true))?.id,
      sleepingSelectedTab(tabs(false)),
    ]).toStrictEqual(["s", undefined]);
  });
});
