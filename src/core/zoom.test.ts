import { describe, expect, it } from "vitest";

import { APPS } from "./apps.ts";
import { decodeState, encodeState } from "./state.ts";
import type { State } from "./state.ts";
import {
  ZOOM_KEYS,
  ZOOM_LEVELS,
  nextZoom,
  profileZoom,
  stepZoom,
  zoomAppFor,
} from "./zoom.ts";

const PROFILE = "p1";
const OTHER = "p2";

const stateWith = (zoom?: unknown): State => {
  const decoded = decodeState({
    version: 1,
    profiles: [
      { id: PROFILE, name: "Default", ...(zoom !== undefined && { zoom }) },
      { id: OTHER, name: "Work", zoom: { calendar: 2 } },
    ],
    selectedProfileId: PROFILE,
  });

  if (decoded.kind !== "read") {
    throw new Error("The fixture does not decode");
  }

  return decoded.value;
};

/** The profile's `zoom` as the file would hold it after `next`. */
const storedZoom = (next: State | undefined) => {
  const encoded = encodeState(next ?? stateWith()) as {
    profiles: Record<string, unknown>[];
  };
  const [profile] = encoded.profiles;

  return profile && Object.hasOwn(profile, "zoom") ? profile.zoom : "absent";
};

const steps = (from: number, change: "in" | "out", count: number) => {
  const seen: number[] = [];
  let factor = from;

  for (let step = 0; step < count; step += 1) {
    factor = nextZoom(factor, change);
    seen.push(factor);
  }

  return seen;
};

describe(nextZoom, () => {
  it("steps through Chrome's levels from 25% to 500%", () => {
    expect(steps(0.25, "in", 16)).toStrictEqual(ZOOM_LEVELS.slice(1));
    expect(steps(5, "out", 16)).toStrictEqual(
      ZOOM_LEVELS.slice(0, -1).toReversed()
    );
  });

  it("changes nothing past either end, and Actual Size sets 100%", () => {
    expect([
      nextZoom(5, "in"),
      nextZoom(0.25, "out"),
      nextZoom(2.5, "reset"),
      nextZoom(0.25, "reset"),
    ]).toStrictEqual([5, 0.25, 1, 1]);
  });

  it("takes a factor within 0.001 of a level as that level", () => {
    expect([
      nextZoom(1.1009, "in"),
      nextZoom(1.0991, "out"),
      nextZoom(0.3334, "in"),
      nextZoom(1.102, "out"),
    ]).toStrictEqual([1.25, 1, 0.5, 1.1]);
  });

  it("steps a factor between levels, or past either end, to the next level from where it is", () => {
    expect([
      nextZoom(1.05, "in"),
      nextZoom(1.05, "out"),
      nextZoom(7, "out"),
      nextZoom(7, "in"),
      nextZoom(0.1, "in"),
      nextZoom(0.1, "out"),
    ]).toStrictEqual([1.1, 1, 5, 7, 0.25, 0.1]);
  });
});

describe(profileZoom, () => {
  it("reads each app's stored factor in the profile, 100% where it has none", () => {
    const state = stateWith({ calendar: 1.25, gmail: 0.9 });

    expect([
      profileZoom(state, PROFILE, "calendar"),
      profileZoom(state, PROFILE, "gmail"),
      profileZoom(state, PROFILE, "drive"),
      profileZoom(state, OTHER, "calendar"),
      profileZoom(state, OTHER, "gmail"),
    ]).toStrictEqual([1.25, 0.9, 1, 2, 1]);
  });

  it("shows a factor outside 25% to 500% at the nearer end", () => {
    const state = stateWith({ calendar: 7, drive: 0.1, meet: -3 });

    expect([
      profileZoom(state, PROFILE, "calendar"),
      profileZoom(state, PROFILE, "drive"),
      profileZoom(state, PROFILE, "meet"),
    ]).toStrictEqual([5, 0.25, 0.25]);
  });

  it("reads anything but a finite number, and a zoom that is no object, as 100%", () => {
    expect([
      profileZoom(stateWith({ calendar: "1.5" }), PROFILE, "calendar"),
      profileZoom(stateWith({ calendar: null }), PROFILE, "calendar"),
      profileZoom(stateWith({ calendar: {} }), PROFILE, "calendar"),
      profileZoom(stateWith([1.5]), PROFILE, "calendar"),
      profileZoom(stateWith(1.5), PROFILE, "calendar"),
      profileZoom(stateWith("big"), PROFILE, "calendar"),
      profileZoom(stateWith(), "unknown", "calendar"),
      profileZoom(stateWith({ later: 2 }), PROFILE, "later"),
    ]).toStrictEqual([1, 1, 1, 1, 1, 1, 1, 1]);
  });

  it("reads no v3 key", () => {
    const state = stateWith();
    const withV3: State = {
      ...state,
      workspaceApps: { zoomFactors: { calendar: 1.5 }, persistZoom: true },
      profiles: state.profiles.map((profile) => ({
        ...profile,
        zoomFactors: { calendar: 1.5 },
      })),
    };

    expect(profileZoom(withV3, PROFILE, "calendar")).toBe(1);
  });
});

describe(stepZoom, () => {
  it("stores the app's next factor in the profile under its own id, the other entries and profiles kept", () => {
    const next = stepZoom(stateWith({ gmail: 0.9 }), PROFILE, "calendar", "in");

    expect(storedZoom(next)).toStrictEqual({ gmail: 0.9, calendar: 1.1 });
    expect(next && profileZoom(next, OTHER, "calendar")).toBe(2);
  });

  it("removes the entry at 100%, and a zoom left empty", () => {
    expect([
      storedZoom(
        stepZoom(
          stateWith({ calendar: 1.1, gmail: 2 }),
          PROFILE,
          "calendar",
          "out"
        )
      ),
      storedZoom(
        stepZoom(stateWith({ calendar: 1.1 }), PROFILE, "calendar", "out")
      ),
      storedZoom(
        stepZoom(stateWith({ calendar: 3 }), PROFILE, "calendar", "reset")
      ),
    ]).toStrictEqual([{ gmail: 2 }, "absent", "absent"]);
  });

  it("changes nothing at either end, nor resets an app at 100%", () => {
    expect([
      stepZoom(stateWith({ calendar: 5 }), PROFILE, "calendar", "in"),
      stepZoom(stateWith({ calendar: 0.25 }), PROFILE, "calendar", "out"),
      stepZoom(stateWith(), PROFILE, "calendar", "reset"),
    ]).toStrictEqual([undefined, undefined, undefined]);
  });

  it("changes nothing for a profile or an app it does not know", () => {
    expect([
      stepZoom(stateWith(), "unknown", "calendar", "in"),
      stepZoom(stateWith(), PROFILE, "later", "in"),
    ]).toStrictEqual([undefined, undefined]);
  });

  it("steps a stored factor that is no level from where it is", () => {
    expect([
      storedZoom(
        stepZoom(stateWith({ calendar: 7 }), PROFILE, "calendar", "out")
      ),
      storedZoom(
        stepZoom(stateWith({ calendar: 1.05 }), PROFILE, "calendar", "in")
      ),
    ]).toStrictEqual([{ calendar: 5 }, { calendar: 1.1 }]);
  });

  it("writes back as found every entry it does not change: a value that is no number, an app it does not know", () => {
    const found = { gmail: "big", later: 3, calendar: null };

    expect(
      storedZoom(stepZoom(stateWith(found), PROFILE, "drive", "in"))
    ).toStrictEqual({ ...found, drive: 1.1 });
  });

  it("replaces an entry that is no number when that app's zoom changes, from 100%", () => {
    expect(
      storedZoom(
        stepZoom(stateWith({ calendar: "big" }), PROFILE, "calendar", "in")
      )
    ).toStrictEqual({ calendar: 1.1 });
  });

  it("replaces a zoom that is no object with the one changed entry", () => {
    expect([
      storedZoom(stepZoom(stateWith([1.5]), PROFILE, "calendar", "out")),
      storedZoom(stepZoom(stateWith("big"), PROFILE, "gmail", "in")),
    ]).toStrictEqual([{ calendar: 0.9 }, { gmail: 1.1 }]);
  });

  it("keeps a zoom that is no object as found until a zoom changes", () => {
    expect([
      storedZoom(stateWith([1.5])),
      storedZoom(stepZoom(stateWith("big"), PROFILE, "gmail", "reset")),
    ]).toStrictEqual([[1.5], "absent"]);
  });
});

describe("the zoom keys", () => {
  it("gives Sheets and Slides Docs' key and every other app its own", () => {
    expect(
      Object.fromEntries(APPS.map(({ id }) => [id, ZOOM_KEYS[id]]))
    ).toStrictEqual({
      gmail: "gmail",
      admin: "admin",
      ads: "ads",
      analytics: "analytics",
      appsScript: "appsScript",
      calendar: "calendar",
      chat: "chat",
      classroom: "classroom",
      contacts: "contacts",
      docs: "docs",
      drive: "drive",
      forms: "forms",
      gemini: "gemini",
      notebook: "notebook",
      groups: "groups",
      keep: "keep",
      meet: "meet",
      myaccount: "myaccount",
      photos: "photos",
      searchConsole: "searchConsole",
      sheets: "docs",
      sites: "sites",
      slides: "docs",
      tasks: "tasks",
      vids: "vids",
      voice: "voice",
    });
  });

  it("reads and writes Docs, Sheets and Slides under one docs entry, so a change to one is a change to all three", () => {
    const next = stepZoom(stateWith(), PROFILE, "sheets", "in");

    expect(storedZoom(next)).toStrictEqual({ docs: 1.1 });
    expect(
      ["docs", "sheets", "slides", "drive"].map(
        (app) => next && profileZoom(next, PROFILE, app)
      )
    ).toStrictEqual([1.1, 1.1, 1.1, 1]);
    expect(
      storedZoom(stepZoom(stateWith({ docs: 1.1 }), PROFILE, "slides", "in"))
    ).toStrictEqual({ docs: 1.25 });
  });

  it("reads an entry under sheets or slides as nothing and writes it back as found", () => {
    const state = stateWith({ sheets: 2, slides: 3 });

    expect(
      ["docs", "sheets", "slides"].map((app) =>
        profileZoom(state, PROFILE, app)
      )
    ).toStrictEqual([1, 1, 1]);
    expect(storedZoom(stepZoom(state, PROFILE, "sheets", "in"))).toStrictEqual({
      sheets: 2,
      slides: 3,
      docs: 1.1,
    });
  });
});

describe(zoomAppFor, () => {
  it("takes the app that claims the URL, else the fallback, else none", () => {
    expect([
      zoomAppFor(APPS, "https://calendar.google.com/calendar/r"),
      zoomAppFor(APPS, "https://docs.google.com/spreadsheets/d/1", "calendar"),
      zoomAppFor(APPS, "https://example.com/", "calendar"),
      zoomAppFor(APPS, "https://example.com/"),
      zoomAppFor(APPS, "about:blank", "gmail"),
    ]).toStrictEqual(["calendar", "sheets", "calendar", undefined, "gmail"]);
  });
});
