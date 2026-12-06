import { describe, expect, it } from "vitest";

import { decodeState, encodeState } from "./state.ts";
import type { State } from "./state.ts";
import {
  TITLEBAR_APP_IDS,
  addTitlebarApp,
  moveTitlebarApp,
  removeTitlebarApp,
  titlebarApps,
} from "./titlebar-apps.ts";

const PROFILE = "p1";
const OTHER = "p2";

const stateWith = (list?: unknown): State => {
  const decoded = decodeState({
    version: 1,
    profiles: [
      {
        id: PROFILE,
        name: "Default",
        ...(list !== undefined && { titlebarApps: list }),
      },
      { id: OTHER, name: "Work", titlebarApps: ["meet"] },
    ],
    selectedProfileId: PROFILE,
  });

  if (decoded.kind !== "read") {
    throw new Error("The state did not decode");
  }

  return decoded.value;
};

const written = (state: State | undefined) =>
  state &&
  (encodeState(state) as { profiles: Record<string, unknown>[] }).profiles.map(
    (profile) => profile.titlebarApps
  );

describe(titlebarApps, () => {
  it("offers every Google app but Gmail, in the launcher's order", () => {
    expect(TITLEBAR_APP_IDS).toStrictEqual([
      "calendar",
      "drive",
      "docs",
      "sheets",
      "slides",
      "meet",
    ]);
  });

  it("is empty for a new profile and for one that never chose any", () => {
    expect(titlebarApps(stateWith(), PROFILE)).toStrictEqual([]);
  });

  it("shows the apps in their stored order, each once at its first place, leaving out Gmail, ids it does not know and non-strings", () => {
    const state = stateWith([
      "drive",
      "gmail",
      "chat",
      7,
      null,
      { id: "docs" },
      "calendar",
      "drive",
    ]);

    expect([
      titlebarApps(state, PROFILE),
      titlebarApps(state, OTHER),
    ]).toStrictEqual([["drive", "calendar"], ["meet"]]);
  });

  it("reads a value that is no list as none, and writes it back as found", () => {
    const state = stateWith({ calendar: true });

    expect([titlebarApps(state, PROFILE), written(state)]).toStrictEqual([
      [],
      [{ calendar: true }, ["meet"]],
    ]);
  });
});

describe(addTitlebarApp, () => {
  it("adds the app last, every stored entry kept where it was", () => {
    expect(
      written(
        addTitlebarApp(stateWith(["gmail", "chat", "drive"]), PROFILE, "docs")
      )
    ).toStrictEqual([["gmail", "chat", "drive", "docs"], ["meet"]]);
  });

  it("starts a list for a profile with none, and replaces a value that is no list with the app alone", () => {
    expect([
      written(addTitlebarApp(stateWith(), PROFILE, "calendar"))?.[0],
      written(addTitlebarApp(stateWith("calendar"), PROFILE, "meet"))?.[0],
    ]).toStrictEqual([["calendar"], ["meet"]]);
  });

  it("adds nothing that shows already, nor Gmail, an id it does not know, or to a profile it does not know", () => {
    const state = stateWith(["drive"]);

    expect([
      addTitlebarApp(state, PROFILE, "drive"),
      addTitlebarApp(state, PROFILE, "gmail"),
      addTitlebarApp(state, PROFILE, "chat"),
      addTitlebarApp(state, "gone", "docs"),
    ]).toStrictEqual([undefined, undefined, undefined, undefined]);
  });
});

describe(removeTitlebarApp, () => {
  it("takes out every entry of the app, keeping the rest in their order", () => {
    expect(
      written(
        removeTitlebarApp(
          stateWith(["drive", "gmail", "calendar", "chat", "drive", 3]),
          PROFILE,
          "drive"
        )
      )
    ).toStrictEqual([["gmail", "calendar", "chat", 3], ["meet"]]);
  });

  it("removes nothing that does not show", () => {
    expect([
      removeTitlebarApp(stateWith(["gmail", "chat"]), PROFILE, "gmail"),
      removeTitlebarApp(stateWith(["gmail", "chat"]), PROFILE, "chat"),
      removeTitlebarApp(stateWith(["drive"]), PROFILE, "docs"),
      removeTitlebarApp(stateWith("drive"), PROFILE, "drive"),
    ]).toStrictEqual([undefined, undefined, undefined, undefined]);
  });
});

describe(moveTitlebarApp, () => {
  it("moves an app among the shown ones, each entry that does not show staying at its index", () => {
    const state = stateWith(["calendar", "chat", "drive", "gmail", "docs"]);

    expect([
      written(moveTitlebarApp(state, PROFILE, "docs", 0))?.[0],
      written(moveTitlebarApp(state, PROFILE, "calendar", 2))?.[0],
      written(moveTitlebarApp(state, PROFILE, "drive", 0))?.[0],
    ]).toStrictEqual([
      ["docs", "chat", "calendar", "gmail", "drive"],
      ["drive", "chat", "docs", "gmail", "calendar"],
      ["drive", "chat", "calendar", "gmail", "docs"],
    ]);
  });

  it("moves an app's first entry and drops its repeats, another app's repeats kept", () => {
    const state = stateWith(["calendar", "drive", "calendar", "drive", "docs"]);
    const moved = moveTitlebarApp(state, PROFILE, "calendar", 2);

    expect([
      written(moved)?.[0],
      moved && titlebarApps(moved, PROFILE),
    ]).toStrictEqual([
      ["drive", "docs", "drive", "calendar"],
      ["drive", "docs", "calendar"],
    ]);
  });

  it("keeps another app's repeat at its index between the shown slots it moves across", () => {
    const moved = moveTitlebarApp(
      stateWith(["calendar", "drive", "calendar", "docs"]),
      PROFILE,
      "drive",
      2
    );

    expect([
      written(moved)?.[0],
      moved && titlebarApps(moved, PROFILE),
    ]).toStrictEqual([
      ["calendar", "docs", "calendar", "drive"],
      ["calendar", "docs", "drive"],
    ]);
  });

  it("drops an app's repeats even when it stays at its place", () => {
    expect(
      written(
        moveTitlebarApp(
          stateWith(["drive", "docs", "drive"]),
          PROFILE,
          "drive",
          0
        )
      )?.[0]
    ).toStrictEqual(["drive", "docs"]);
  });

  it("moves nothing that does not show, out of range, or to where it is", () => {
    const state = stateWith(["drive", "docs", "gmail"]);

    expect([
      moveTitlebarApp(state, PROFILE, "gmail", 0),
      moveTitlebarApp(state, PROFILE, "meet", 0),
      moveTitlebarApp(state, PROFILE, "drive", 2),
      moveTitlebarApp(state, PROFILE, "drive", -1),
      moveTitlebarApp(state, PROFILE, "drive", 0),
      moveTitlebarApp(stateWith("drive"), PROFILE, "drive", 0),
    ]).toStrictEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});
