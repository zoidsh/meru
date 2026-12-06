import { describe, expect, it } from "vitest";

import { recordInto } from "#core/log.fake.ts";
import type { TabKey } from "#core/tabs.ts";
import type { ZoomChange, ZoomTarget } from "#core/zoom.ts";

import { createZoom, zoomTarget } from "./zoom.ts";
import type { ZoomFocus } from "./zoom.ts";

const FRONT: ZoomTarget = { profileId: "a", appId: "calendar" };
const OWN_WINDOW: TabKey = { profileId: "b", tabId: "d1" };

/**
 * The target with `focus` holding the keys, over tabs whose front page is
 * Calendar's in profile a, and whose own window shows Docs in profile b;
 * `asleep` gives the front tab no page.
 */
const targetWith = (focus: ZoomFocus, asleep = false) =>
  zoomTarget({
    focus: () => focus,
    tabTarget: (ownWindow) => {
      if (ownWindow) {
        return { profileId: ownWindow.profileId, appId: "docs" };
      }

      return asleep ? undefined : FRONT;
    },
  });

describe(zoomTarget, () => {
  it("names the main window's front page, whatever of the window has the keys: its page, the sidebar, the titlebar or an overlay over it", () => {
    expect(targetWith({ kind: "tabs", ownWindow: undefined })).toStrictEqual(
      FRONT
    );
  });

  it("names the page of the tab whose own window has the keys, its titlebar, find bar or card among them", () => {
    expect(targetWith({ kind: "tabs", ownWindow: OWN_WINDOW })).toStrictEqual({
      profileId: "b",
      appId: "docs",
    });
  });

  it("names nothing while the front tab has no page, or Settings has the keys", () => {
    expect([
      targetWith({ kind: "tabs", ownWindow: undefined }, true),
      targetWith({ kind: "settings" }),
    ]).toStrictEqual([undefined, undefined]);
  });
});

const setup = ({
  target = FRONT,
  changes = true,
  fails = false,
}: {
  target?: ZoomTarget;
  /** Whether a step changes the factor, as one at either end does not. */
  changes?: boolean;
  fails?: boolean;
} = {}) => {
  const steps: string[] = [];
  const logs: string[] = [];
  const zoom = createZoom({
    target: () => target,
    setZoom: (profileId, appId, change) => {
      steps.push(`set ${profileId} ${appId} ${change}`);

      return fails
        ? Promise.reject(new Error("disk full"))
        : Promise.resolve(changes);
    },
    apply: (profileId) => {
      steps.push(`apply ${profileId}`);
    },
    log: recordInto(logs),
  });

  return {
    zoom: async (change: ZoomChange) => {
      await zoom(change);
    },
    steps,
    logs,
  };
};

describe(createZoom, () => {
  it("steps the target app's factor in its profile, then sets every page of that profile to what is stored", async () => {
    const { zoom, steps } = setup();

    await zoom("in");
    await zoom("reset");

    expect(steps).toStrictEqual([
      "set a calendar in",
      "apply a",
      "set a calendar reset",
      "apply a",
    ]);
  });

  it("sets no page when the factor did not change", async () => {
    const { zoom, steps } = setup({ changes: false });

    await zoom("out");

    expect(steps).toStrictEqual(["set a calendar out"]);
  });

  it("logs a factor that could not be kept, setting no page", async () => {
    const { zoom, steps, logs } = setup({ fails: true });

    await zoom("in");

    expect([steps, logs.map((line) => line.split(" ")[0])]).toStrictEqual([
      ["set a calendar in"],
      ["zoom-save-failed"],
    ]);
  });
});
