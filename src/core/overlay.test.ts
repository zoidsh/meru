import { describe, expect, it } from "vitest";

import { APPS, findApp } from "./apps.ts";
import {
  OVERLAY_FRAME_NAME,
  TOAST_MESSAGES,
  coversPage,
  leavesViewFree,
  offersUpgrade,
  overlayRectangle,
  overlayWidth,
  isShellDocument,
  staysOpenOnBlur,
  staysOpenOnPressOutside,
  transitionOverlay,
} from "./overlay.ts";
import type { Overlay } from "./overlay.ts";
import {
  OWN_WINDOW_FRAME_PREFIX,
  ownWindowCardFrameName,
  ownWindowFindFrameName,
  ownWindowFrameName,
} from "./own-window.ts";
import { newProfile, removeProfile, selectProfile } from "./state.ts";
import type { State } from "./state.ts";
import { openTab, selectTab } from "./tabs.ts";

const two: State = {
  version: 1,
  profiles: [newProfile("a", "Default"), newProfile("b", "Profile 2")],
  selectedProfileId: "a",
};

const openAppA: Overlay = { kind: "open-app", profileId: "a" };
const openAppB: Overlay = { kind: "open-app", profileId: "b" };
const findA: Overlay = { kind: "find", profileId: "a", tabId: "gmail" };

const searchesA: Overlay = { kind: "saved-searches", profileId: "a" };

const changed = (current: Overlay | undefined, next: State | undefined) =>
  transitionOverlay(current, {
    kind: "state-changed",
    previous: two,
    next: next as State,
  });

describe(transitionOverlay, () => {
  it("opens one, replaces it with the next, and closes", () => {
    const opened = transitionOverlay(undefined, {
      kind: "open",
      overlay: openAppA,
    });

    expect(opened).toStrictEqual(openAppA);
    expect(
      transitionOverlay(opened, { kind: "open", overlay: findA })
    ).toStrictEqual(findA);
    expect(transitionOverlay(opened, { kind: "close" })).toBeUndefined();
  });

  it("keeps the update card through another profile or tab selected", () => {
    const card: Overlay = { kind: "update", card: "ready", version: "4.2.0" };

    expect(changed(card, selectProfile(two, "b"))).toStrictEqual(card);
  });

  it("keeps a toast open through a change of state, until it is replaced or closes", () => {
    const toast: Overlay = { kind: "toast", message: "no-room" };

    expect([
      changed(toast, selectProfile(two, "b")),
      transitionOverlay(toast, { kind: "open", overlay: openAppA }),
    ]).toStrictEqual([toast, openAppA]);
  });

  it("closes when another profile is selected", () => {
    expect(
      [openAppA, searchesA, findA].map((open) =>
        changed(open, selectProfile(two, "b"))
      )
    ).toStrictEqual([undefined, undefined, undefined]);
  });

  it("closes when another tab of the profile is selected", () => {
    const calendar = findApp(APPS, "calendar");

    if (!calendar) {
      throw new Error("No Calendar in the registry");
    }

    const withCalendar = openTab(two, "a", calendar, calendar.home, () => "cal")
      ?.state as State;

    const next = selectTab(withCalendar, {
      profileId: "a",
      tabId: "gmail",
    }) as State;

    expect(
      [openAppA, searchesA, { ...findA, tabId: "cal" } as const].map((open) =>
        transitionOverlay(open, {
          kind: "state-changed",
          previous: withCalendar,
          next,
        })
      )
    ).toStrictEqual([undefined, undefined, undefined]);
  });

  it("closes when its profile goes", () => {
    const withoutB = removeProfile(two, "b") as State;

    expect(changed(openAppB, withoutB)).toBeUndefined();
  });

  it("keeps the unified inbox open through another profile selected, which closes it itself", () => {
    expect(changed({ kind: "inbox" }, selectProfile(two, "b"))).toStrictEqual({
      kind: "inbox",
    });
  });

  it("stays open through a change that leaves what is underneath", () => {
    const renamed: State = {
      ...two,
      profiles: [newProfile("a", "Work"), newProfile("b", "Profile 2")],
    };

    expect(changed(openAppA, renamed)).toStrictEqual(openAppA);
    expect(changed(openAppB, renamed)).toStrictEqual(openAppB);
    expect(changed(findA, renamed)).toStrictEqual(findA);
    expect(changed(undefined, renamed)).toBeUndefined();
  });
});

describe(overlayRectangle, () => {
  it("puts a card's view over the page area", () => {
    expect(
      overlayRectangle(
        { width: 1000, height: 700 },
        { sidebar: "narrow", trialFooter: false },
        "linux",
        {
          kind: "open-app",
        }
      )
    ).toStrictEqual({ x: 64, y: 40, width: 928, height: 652 });
  });

  it("puts a toast's view in the page area's bottom right corner, no larger than the area", () => {
    expect([
      overlayRectangle(
        { width: 1000, height: 700 },
        { sidebar: "narrow", trialFooter: false },
        "linux",
        {
          kind: "toast",
        }
      ),
      overlayRectangle(
        { width: 300, height: 100 },
        { sidebar: "hidden", trialFooter: false },
        "linux",
        {
          kind: "toast",
        }
      ),
    ]).toStrictEqual([
      { x: 576, y: 596, width: 416, height: 96 },
      { x: 8, y: 40, width: 284, height: 52 },
    ]);
  });

  it("puts the update card's view in the page area's bottom right corner, the card and its 8px inset", () => {
    expect(
      overlayRectangle(
        { width: 1000, height: 700 },
        { sidebar: "narrow", trialFooter: false },
        "linux",
        { kind: "update" }
      )
    ).toStrictEqual({ x: 664, y: 560, width: 328, height: 132 });
  });

  it("puts the find bar's view at the top right of the focused pane, or of the page area", () => {
    const size = { width: 1000, height: 700 };

    expect([
      overlayRectangle(
        size,
        { sidebar: "narrow", trialFooter: false },
        "linux",
        { kind: "find" }
      ),
      overlayRectangle(
        size,
        { sidebar: "narrow", trialFooter: false },
        "linux",
        { kind: "find" },
        { x: 0, y: 326, width: 928, height: 326 }
      ),
    ]).toStrictEqual([
      { x: 631, y: 48, width: 353, height: 40 },
      { x: 631, y: 374, width: 353, height: 40 },
    ]);
  });
});

describe(coversPage, () => {
  it("is a card, never the find bar, a toast or a drop", () => {
    expect(
      (
        ["open-app", "inbox", "downloads", "find", "toast", "drop"] as const
      ).map((kind) => coversPage({ kind }))
    ).toStrictEqual([true, true, true, false, false, false]);
    expect(coversPage({ kind: "update" })).toBeFalsy();
    expect(coversPage(undefined)).toBeFalsy();
  });
});

const EVERY_KIND = [
  "find",
  "license",
  "update",
  "screen-picker",
  "open-app",
  "inbox",
  "downloads",
  "toast",
  "drop",
  "profile-question",
] as const;

describe(staysOpenOnPressOutside, () => {
  it("is the find bar, the license notice and the update card", () => {
    expect(
      EVERY_KIND.map((kind) => staysOpenOnPressOutside({ kind }))
    ).toStrictEqual([
      true,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(staysOpenOnPressOutside(undefined)).toBeFalsy();
  });
});

describe(staysOpenOnBlur, () => {
  it("is those, the screen picker, a toast and the profile question, which the window losing focus leaves", () => {
    expect(EVERY_KIND.map((kind) => staysOpenOnBlur({ kind }))).toStrictEqual([
      true,
      true,
      true,
      true,
      false,
      false,
      false,
      true,
      false,
      true,
    ]);
    expect(staysOpenOnBlur(undefined)).toBeFalsy();
  });
});

describe("the screen picker", () => {
  it("is a wide card over the page, which a press outside closes", () => {
    expect(coversPage({ kind: "screen-picker" })).toBeTruthy();
    expect(overlayWidth({ kind: "screen-picker" })).toBe("wide");
  });

  it("closes as another tab is selected, or its profile goes", () => {
    const picker: Overlay = {
      kind: "screen-picker",
      profileId: "a",
      tabId: "gmail",
    };

    expect([
      changed(picker, two),
      changed(picker, selectProfile(two, "b")),
      changed(picker, removeProfile(two, "a")),
    ]).toStrictEqual([picker, undefined, undefined]);
  });
});

describe("the chosen-apps launcher", () => {
  const chosenA: Overlay = {
    kind: "titlebar-apps",
    profileId: "a",
    apps: ["calendar", "drive"],
  };

  it("is a medium card over the page, which a press outside and the window losing focus close", () => {
    expect([
      coversPage(chosenA),
      overlayWidth(chosenA),
      staysOpenOnPressOutside(chosenA),
      staysOpenOnBlur(chosenA),
    ]).toStrictEqual([true, "medium", false, false]);
  });

  it("closes as another profile is selected or its profile goes, and stays through a change that leaves what is underneath", () => {
    const renamed: State = {
      ...two,
      profiles: [newProfile("a", "Work"), newProfile("b", "Profile 2")],
    };

    expect([
      changed(chosenA, selectProfile(two, "b")),
      changed(chosenA, removeProfile(two, "a")),
      changed(chosenA, renamed),
    ]).toStrictEqual([undefined, undefined, chosenA]);
  });

  it("replaces New tab, and New tab replaces it", () => {
    expect([
      transitionOverlay(openAppA, { kind: "open", overlay: chosenA }),
      transitionOverlay(chosenA, { kind: "open", overlay: openAppA }),
    ]).toStrictEqual([chosenA, openAppA]);
  });
});

describe("the profile question", () => {
  it("is a medium card over the page, which a press outside closes, kept as another profile or tab is selected", () => {
    const question: Overlay = {
      kind: "profile-question",
      profileIds: ["a", "b"],
    };

    expect([
      coversPage(question),
      overlayWidth(question),
      staysOpenOnPressOutside(question),
      changed(question, selectProfile(two, "b")),
    ]).toStrictEqual([true, "medium", false, question]);
  });
});

describe(leavesViewFree, () => {
  it("is nothing open, or the update card, which gives way to what waits", () => {
    expect([
      leavesViewFree(undefined),
      leavesViewFree({ kind: "update" }),
      ...(["find", "license", "toast", "open-app", "downloads"] as const).map(
        (kind) => leavesViewFree({ kind })
      ),
    ]).toStrictEqual([true, true, false, false, false, false, false]);
  });
});

describe(overlayWidth, () => {
  it("is the inbox's own for the unified inbox, wide for the screen picker, medium for New tab and Downloads, narrow for Saved searches", () => {
    expect([
      overlayWidth({ kind: "inbox" }),
      overlayWidth({ kind: "screen-picker" }),
      overlayWidth(openAppA),
      overlayWidth({ kind: "downloads" }),
      overlayWidth(searchesA),
    ]).toStrictEqual(["inbox", "wide", "medium", "medium", "narrow"]);
  });
});

describe(isShellDocument, () => {
  it("is only the overlay's blank document or an own window's titlebar, find bar or Downloads card", () => {
    expect(
      [
        OVERLAY_FRAME_NAME,
        ownWindowFrameName({ profileId: "a", tabId: "t" }),
        ownWindowFindFrameName({ profileId: "a", tabId: "t" }),
        ownWindowCardFrameName({ profileId: "a", tabId: "t" }),
        `${OWN_WINDOW_FRAME_PREFIX}["a"]`,
        "another-name",
        "",
        "elsewhere",
      ].map((frameName) => isShellDocument({ url: "about:blank", frameName }))
    ).toStrictEqual([true, true, true, true, false, false, false, false]);
    expect(
      [
        "https://mail.google.com/",
        "about:blank#x",
        "meru-app://shell/index.html",
      ].map((url) => isShellDocument({ url, frameName: OVERLAY_FRAME_NAME }))
    ).toStrictEqual([false, false, false]);
  });
});

describe(offersUpgrade, () => {
  it("is the toasts saying what needs Meru Pro, and no other", () => {
    expect(
      TOAST_MESSAGES.filter((message) => offersUpgrade(message))
    ).toStrictEqual([
      "one-profile",
      "email-links-pro",
      "meru-links-pro",
      "web-links-pro",
    ]);
  });
});
