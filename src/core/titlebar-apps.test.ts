import { describe, expect, it } from "vitest";

import type { Platform } from "./platform.ts";
import {
  TITLEBAR_APPS_DISPLAYS,
  TITLEBAR_APPS_PLACEMENTS,
} from "./settings.ts";
import type { TitlebarAppsDisplay } from "./settings.ts";
import { SIDEBAR_STATES } from "./sidebar.ts";
import { decodeState, encodeState } from "./state.ts";
import type { State } from "./state.ts";
import {
  TITLEBAR_APP_IDS,
  addTitlebarApp,
  appButtonsFit,
  clickRequest,
  createRepeatOpenGuard,
  keyRequest,
  moveTitlebarApp,
  readTitlebarApps,
  removeTitlebarApp,
  titlebarApps,
  titlebarAppsControl,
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
  it("offers every listed Google app but Gmail, in the launcher's order", () => {
    expect(TITLEBAR_APP_IDS).toStrictEqual([
      "admin",
      "ads",
      "analytics",
      "appsScript",
      "calendar",
      "chat",
      "classroom",
      "contacts",
      "docs",
      "drive",
      "forms",
      "gemini",
      "notebook",
      "groups",
      "keep",
      "meet",
      "photos",
      "searchConsole",
      "sheets",
      "sites",
      "slides",
      "tasks",
      "vids",
      "voice",
    ]);
  });

  it("is empty for a new profile and for one that never chose any", () => {
    expect(titlebarApps(stateWith(), PROFILE)).toStrictEqual([]);
  });

  it("shows the apps in their stored order, each once at its first place, leaving out Gmail, ids it does not know and non-strings", () => {
    const state = stateWith([
      "drive",
      "gmail",
      "wave",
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

  it("reads a stored My Account, which no list offers, as absent, and writes it back as found", () => {
    const state = stateWith(["myaccount", "drive"]);

    expect([
      readTitlebarApps(["myaccount", "drive"]),
      titlebarApps(state, PROFILE),
      written(state),
      written(addTitlebarApp(state, PROFILE, "docs"))?.[0],
      addTitlebarApp(state, PROFILE, "myaccount"),
    ]).toStrictEqual([
      ["drive"],
      ["drive"],
      [["myaccount", "drive"], ["meet"]],
      ["myaccount", "drive", "docs"],
      undefined,
    ]);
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
        addTitlebarApp(stateWith(["gmail", "wave", "drive"]), PROFILE, "docs")
      )
    ).toStrictEqual([["gmail", "wave", "drive", "docs"], ["meet"]]);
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
      addTitlebarApp(state, PROFILE, "wave"),
      addTitlebarApp(state, "gone", "docs"),
    ]).toStrictEqual([undefined, undefined, undefined, undefined]);
  });
});

describe(removeTitlebarApp, () => {
  it("takes out every entry of the app, keeping the rest in their order", () => {
    expect(
      written(
        removeTitlebarApp(
          stateWith(["drive", "gmail", "calendar", "wave", "drive", 3]),
          PROFILE,
          "drive"
        )
      )
    ).toStrictEqual([["gmail", "calendar", "wave", 3], ["meet"]]);
  });

  it("removes nothing that does not show", () => {
    expect([
      removeTitlebarApp(stateWith(["gmail", "wave"]), PROFILE, "gmail"),
      removeTitlebarApp(stateWith(["gmail", "wave"]), PROFILE, "wave"),
      removeTitlebarApp(stateWith(["drive"]), PROFILE, "docs"),
      removeTitlebarApp(stateWith("drive"), PROFILE, "drive"),
    ]).toStrictEqual([undefined, undefined, undefined, undefined]);
  });
});

describe(moveTitlebarApp, () => {
  it("moves an app among the shown ones, each entry that does not show staying at its index", () => {
    const state = stateWith(["calendar", "wave", "drive", "gmail", "docs"]);

    expect([
      written(moveTitlebarApp(state, PROFILE, "docs", 0))?.[0],
      written(moveTitlebarApp(state, PROFILE, "calendar", 2))?.[0],
      written(moveTitlebarApp(state, PROFILE, "drive", 0))?.[0],
    ]).toStrictEqual([
      ["docs", "wave", "calendar", "gmail", "drive"],
      ["drive", "wave", "docs", "gmail", "calendar"],
      ["drive", "wave", "calendar", "gmail", "docs"],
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

const formInTitlebar = (display: TitlebarAppsDisplay, shown: number) =>
  titlebarAppsControl({
    shown,
    display,
    placement: "titlebar",
    sidebar: "hidden",
  })?.form;

describe(titlebarAppsControl, () => {
  it("draws nothing with no shown apps, whatever the settings and the sidebar", () => {
    const controls = TITLEBAR_APPS_PLACEMENTS.flatMap((placement) =>
      TITLEBAR_APPS_DISPLAYS.flatMap((display) =>
        SIDEBAR_STATES.map((sidebar) =>
          titlebarAppsControl({ shown: 0, display, placement, sidebar })
        )
      )
    );

    expect(controls).toHaveLength(27);
    expect(new Set(controls)).toStrictEqual(new Set([undefined]));
  });

  it("under Title bar stays in the title bar in every sidebar state", () => {
    expect(
      SIDEBAR_STATES.map(
        (sidebar) =>
          titlebarAppsControl({
            shown: 2,
            display: "auto",
            placement: "titlebar",
            sidebar,
          })?.place
      )
    ).toStrictEqual(["titlebar", "titlebar", "titlebar"]);
  });

  it("under Auto is in the title bar while the sidebar is hidden, by the rule or by hand, and at its foot while it shows", () => {
    expect(
      SIDEBAR_STATES.map((sidebar) =>
        titlebarAppsControl({
          shown: 2,
          display: "expanded",
          placement: "auto",
          sidebar,
        })
      )
    ).toStrictEqual([
      { place: "titlebar", form: "buttons" },
      { place: "sidebar", form: "launcher" },
      { place: "sidebar", form: "launcher" },
    ]);
  });

  it("under Sidebar is at the sidebar's foot while it shows, and nowhere while the toggle hides it", () => {
    expect(
      SIDEBAR_STATES.map((sidebar) =>
        titlebarAppsControl({
          shown: 2,
          display: "expanded",
          placement: "sidebar",
          sidebar,
        })
      )
    ).toStrictEqual([
      undefined,
      { place: "sidebar", form: "launcher" },
      { place: "sidebar", form: "launcher" },
    ]);
  });

  it("is always the one button at the sidebar's foot, whatever Display says", () => {
    expect(
      TITLEBAR_APPS_DISPLAYS.map(
        (display) =>
          titlebarAppsControl({
            shown: 1,
            display,
            placement: "sidebar",
            sidebar: "wide",
          })?.form
      )
    ).toStrictEqual(["launcher", "launcher", "launcher"]);
  });

  it("in the title bar draws a button per app when Expanded, the one button when Collapsed, and under Auto buttons for one to three apps and the one button for four or more", () => {
    expect({
      expanded: [1, 3, 4, 6].map((shown) => formInTitlebar("expanded", shown)),
      collapsed: [1, 3, 4, 6].map((shown) =>
        formInTitlebar("collapsed", shown)
      ),
      auto: [1, 2, 3, 4, 6].map((shown) => formInTitlebar("auto", shown)),
    }).toStrictEqual({
      expanded: ["buttons", "buttons", "buttons", "buttons"],
      collapsed: ["launcher", "launcher", "launcher", "launcher"],
      auto: ["buttons", "buttons", "buttons", "launcher", "launcher"],
    });
  });
});

const keys = (held: string) => ({
  metaKey: held.includes("meta"),
  ctrlKey: held.includes("ctrl"),
  shiftKey: held.includes("shift"),
  altKey: held.includes("alt"),
});

const HELD = [
  "",
  "meta",
  "ctrl",
  "shift",
  "alt",
  "meta shift",
  "ctrl shift",
  "meta ctrl",
  "meta alt",
  "ctrl alt",
  "shift alt",
] as const;

const PLATFORMS = ["darwin", "win32", "linux"] as const;

/** The request for a click with each set of keys `HELD` lists. */
const clicks = (platform: Platform, button: number) =>
  Object.fromEntries(
    HELD.map((held) => [
      held || "none",
      clickRequest(platform, { button, ...keys(held) }) ?? "nothing",
    ])
  );

/** The request for a key with each set of keys `HELD` lists. */
const presses = (platform: Platform, key: string) =>
  Object.fromEntries(
    HELD.map((held) => [
      held || "none",
      keyRequest(platform, { key, ...keys(held) }) ?? "nothing",
    ])
  );

describe("the app buttons falling back to the one button", () => {
  it("draws the one button in the title bar, in every Display, while the buttons do not fit, and never moves the control", () => {
    expect(
      TITLEBAR_APPS_DISPLAYS.map((display) =>
        titlebarAppsControl({
          shown: 2,
          display,
          placement: "titlebar",
          sidebar: "wide",
          buttonsFit: false,
        })
      )
    ).toStrictEqual([
      { place: "titlebar", form: "launcher" },
      { place: "titlebar", form: "launcher" },
      { place: "titlebar", form: "launcher" },
    ]);
  });

  it("asks for the room of the buttons not drawn yet, so the buttons, the one button or none drawn give the same answer at each width", () => {
    const step = 32;
    const shown = 7;
    // The title bar's spare room with the buttons drawn; drawn as the one
    // button the group is six steps narrower, and with none seven.
    const answers = [-33, -1, -0.4, 0, 12].map((spare) => [
      appButtonsFit({ spare, shown, step, drawn: shown }),
      appButtonsFit({
        spare: spare + (shown - 1) * step,
        shown,
        step,
        drawn: 1,
      }),
      appButtonsFit({ spare: spare + shown * step, shown, step, drawn: 0 }),
    ]);

    expect(answers).toStrictEqual([
      [false, false, false],
      [false, false, false],
      [true, true, true],
      [true, true, true],
      [true, true, true],
    ]);
  });

  it("fits one app wherever the one button fits", () => {
    expect(
      appButtonsFit({ spare: 0, shown: 1, step: 32, drawn: 1 })
    ).toBeTruthy();
  });
});

describe(clickRequest, () => {
  it("asks for the background on a middle click whatever keys are held, on every platform", () => {
    for (const platform of PLATFORMS) {
      expect(Object.values(clicks(platform, 1))).toStrictEqual(
        HELD.map(() => "background")
      );
    }
  });

  it("opens nothing on a right click, or on the back and forward buttons", () => {
    for (const platform of PLATFORMS) {
      for (const button of [2, 3, 4]) {
        expect(Object.values(clicks(platform, button))).toStrictEqual(
          HELD.map(() => "nothing")
        );
      }
    }
  });

  it("on macOS takes Cmd for the background, Cmd+Shift for a selected tab and Shift for a window, Ctrl+click being the context click and Alt changing nothing", () => {
    expect(clicks("darwin", 0)).toStrictEqual({
      none: "foreground",
      meta: "background",
      ctrl: "nothing",
      shift: "window",
      alt: "foreground",
      "meta shift": "foreground",
      "ctrl shift": "nothing",
      "meta ctrl": "nothing",
      "meta alt": "background",
      "ctrl alt": "nothing",
      "shift alt": "window",
    });
  });

  it("on Windows and Linux takes Ctrl in Cmd's place, the Windows key and Alt changing nothing", () => {
    const expected = {
      none: "foreground",
      meta: "foreground",
      ctrl: "background",
      shift: "window",
      alt: "foreground",
      "meta shift": "window",
      "ctrl shift": "foreground",
      "meta ctrl": "background",
      "meta alt": "foreground",
      "ctrl alt": "background",
      "shift alt": "window",
    };

    expect(clicks("win32", 0)).toStrictEqual(expected);
    expect(clicks("linux", 0)).toStrictEqual(expected);
  });
});

describe(keyRequest, () => {
  it("on macOS acts as a click with the same keys for Enter and Space, Ctrl acting as no key", () => {
    const expected = {
      none: "foreground",
      meta: "background",
      ctrl: "foreground",
      shift: "window",
      alt: "foreground",
      "meta shift": "foreground",
      "ctrl shift": "window",
      "meta ctrl": "background",
      "meta alt": "background",
      "ctrl alt": "foreground",
      "shift alt": "window",
    };

    expect(presses("darwin", "Enter")).toStrictEqual(expected);
    expect(presses("darwin", " ")).toStrictEqual(expected);
  });

  it("on Windows and Linux takes Ctrl in Cmd's place for Enter and Space, the Windows key acting as no key", () => {
    const expected = {
      none: "foreground",
      meta: "foreground",
      ctrl: "background",
      shift: "window",
      alt: "foreground",
      "meta shift": "window",
      "ctrl shift": "foreground",
      "meta ctrl": "background",
      "meta alt": "foreground",
      "ctrl alt": "background",
      "shift alt": "window",
    };

    for (const platform of ["win32", "linux"] as const) {
      expect(presses(platform, "Enter")).toStrictEqual(expected);
      expect(presses(platform, " ")).toStrictEqual(expected);
    }
  });

  it("opens nothing for any other key", () => {
    expect(
      ["a", "Tab", "Escape", "ArrowDown"].map((key) =>
        keyRequest("darwin", { key, ...keys("meta") })
      )
    ).toStrictEqual([undefined, undefined, undefined, undefined]);
  });
});

/** A guard on a clock the test moves on by hand. */
const guarded = () => {
  let clock = 0;

  return {
    opens: createRepeatOpenGuard(() => clock),
    advance: (ms: number) => {
      clock += ms;
    },
  };
};

describe(createRepeatOpenGuard, () => {
  it("opens an app once for a second activation within 500 ms, again after 500 ms with none between, and another app inside the 500 ms", () => {
    const { opens, advance } = guarded();
    const answers = [opens("calendar")];

    advance(499);
    answers.push(opens("calendar"), opens("drive"));
    advance(500);
    answers.push(opens("calendar"), opens("drive"));

    expect(answers).toStrictEqual([true, false, true, true, true]);
  });

  it("counts from the last activation, opened or ignored, so a held key's repeat or a burst of clicks opens one tab", () => {
    const { opens, advance } = guarded();
    const answers = [opens("calendar")];

    for (let repeat = 0; repeat < 30; repeat += 1) {
      advance(33);
      answers.push(opens("calendar"));
    }

    advance(500);
    answers.push(opens("calendar"));

    expect(answers).toStrictEqual([
      true,
      ...Array.from({ length: 30 }, () => false),
      true,
    ]);
  });
});
