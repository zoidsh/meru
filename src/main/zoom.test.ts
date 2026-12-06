import { describe, expect, it } from "vitest";

import { APPS } from "#core/apps.ts";
import { recordInto } from "#core/log.fake.ts";
import type { TabKey } from "#core/tabs.ts";
import type { ZoomChange, ZoomTarget } from "#core/zoom.ts";

import { createSenderRegistry } from "./senders.ts";
import type { SenderIdentity } from "./senders.ts";
import {
  createApplyZoom,
  createZoom,
  createZoomFocus,
  zoomTarget,
} from "./zoom.ts";
import type { ZoomFocus } from "./zoom.ts";

const GMAIL = "https://mail.google.com/mail/u/0/";
const POPOUT = `${GMAIL}popout?ver=1#cmid%3D1`;
const SIGN_IN = "https://accounts.google.com/v3/signin";

const FRONT: ZoomTarget = { profileId: "a", appId: "calendar" };
const OWN_WINDOW: TabKey = { profileId: "b", tabId: "d1" };

const SHELL = 1;
const OVERLAY = 2;
const PAGE = 3;
const SETTINGS = 4;
const POP_OUT = 5;
const COMPOSE = 6;
const POP_UP = 7;
const OTHER_PROFILE_POP_OUT = 8;
const SPLIT_PANE = 9;

/**
 * Each web contents as main's registry has it, and the URL each shows: the
 * shell, its overlay, two tabs' pages, Settings, and windows opened from
 * profile a's tabs or for it, one of b's.
 */
const registered: [number, SenderIdentity, string][] = [
  [SHELL, { role: "shell" }, "meru-app://shell/"],
  [OVERLAY, { role: "overlay" }, "about:blank"],
  [PAGE, { role: "content-view", profileId: "a", tabId: "c1" }, ""],
  [SPLIT_PANE, { role: "content-view", profileId: "a", tabId: "gmail" }, ""],
  [SETTINGS, { role: "settings" }, "meru-app://settings/"],
  [POP_OUT, { role: "child-window", profileId: "a", tabId: "gmail" }, POPOUT],
  [
    COMPOSE,
    { role: "child-window", profileId: "a", tabId: "gmail" },
    `${GMAIL}?extsrc=mailto`,
  ],
  [POP_UP, { role: "child-window", profileId: "a", tabId: "c1" }, SIGN_IN],
  [
    OTHER_PROFILE_POP_OUT,
    { role: "child-window", profileId: "b", tabId: "gmail" },
    POPOUT,
  ],
];

const registry = () => {
  const senders = createSenderRegistry();

  for (const [id, identity] of registered) {
    senders.register(id, identity);
  }

  return senders;
};

const urlOf = (id: number) =>
  registered.find(([candidate]) => candidate === id)?.[2];

/** The focus with the system naming `focused`, `ownWindow`'s window focused or Settings. */
const focusWith = ({
  focused,
  ownWindow,
  settings = false,
}: {
  focused?: number;
  ownWindow?: TabKey;
  settings?: boolean;
}) =>
  createZoomFocus({
    settingsFocused: () => settings,
    ownWindow: () => ownWindow,
    identify: registry().identify,
    pages: { focusedId: () => focused, url: urlOf },
  });

describe(createZoomFocus, () => {
  it("tells a window a page opened, or Meru's compose window, by its profile and where it is", () => {
    expect([
      focusWith({ focused: POP_OUT })(),
      focusWith({})(COMPOSE),
    ]).toStrictEqual([
      { kind: "window", profileId: "a", url: POPOUT },
      { kind: "window", profileId: "a", url: `${GMAIL}?extsrc=mailto` },
    ]);
  });

  it("names the key's own window before the one the system says is focused", () => {
    expect(
      focusWith({ focused: SETTINGS, settings: true })(POP_UP)
    ).toStrictEqual({ kind: "window", profileId: "a", url: SIGN_IN });
  });

  it("tells Settings apart, by its web contents or its window's focus", () => {
    expect([
      focusWith({ focused: SETTINGS })(),
      focusWith({ settings: true })(),
    ]).toStrictEqual([{ kind: "settings" }, { kind: "settings" }]);
  });

  it("takes the shell, its documents and nothing focused as the main window's front tab, or the tab of the own window with the keys", () => {
    expect([
      focusWith({ focused: SHELL })(),
      focusWith({ focused: OVERLAY })(),
      focusWith({})(),
      focusWith({ ownWindow: OWN_WINDOW })(OVERLAY),
    ]).toStrictEqual([
      { kind: "tabs", tab: undefined },
      { kind: "tabs", tab: undefined },
      { kind: "tabs", tab: undefined },
      { kind: "tabs", tab: OWN_WINDOW },
    ]);
  });

  it("takes a tab's page that heard the key or the wheel as its own tab, whichever pane or window has the focus", () => {
    expect([
      focusWith({})(PAGE),
      // The wheel over one pane of a split while the other has the focus.
      focusWith({ focused: PAGE })(SPLIT_PANE),
      // Over the main window while another profile's own window has the keys.
      focusWith({ ownWindow: OWN_WINDOW })(PAGE),
      focusWith({ focused: SPLIT_PANE })(),
    ]).toStrictEqual([
      { kind: "tabs", tab: { profileId: "a", tabId: "c1" } },
      { kind: "tabs", tab: { profileId: "a", tabId: "gmail" } },
      { kind: "tabs", tab: { profileId: "a", tabId: "c1" } },
      { kind: "tabs", tab: { profileId: "a", tabId: "gmail" } },
    ]);
  });
});

/**
 * The target with `focus` holding the keys, over tabs whose front page is
 * Calendar's in profile a, and whose own window shows Docs in profile b;
 * `asleep` gives the front tab no page.
 */
const targetWith = (focus: ZoomFocus, asleep = false) =>
  zoomTarget(focus, {
    apps: APPS,
    tabTarget: (tab) => {
      if (tab) {
        return { profileId: tab.profileId, appId: "docs" };
      }

      return asleep ? undefined : FRONT;
    },
  });

describe(zoomTarget, () => {
  it("names the main window's front page for its shell or an overlay over it, the inbox among them", () => {
    expect(targetWith({ kind: "tabs", tab: undefined })).toStrictEqual(FRONT);
  });

  it("names the page of the tab it is given: the page that heard the key, or the one whose own window has the keys", () => {
    expect(targetWith({ kind: "tabs", tab: OWN_WINDOW })).toStrictEqual({
      profileId: "b",
      appId: "docs",
    });
  });

  it("names the profile's Gmail for a window showing Gmail, a pop-out or the compose window", () => {
    expect([
      targetWith({ kind: "window", profileId: "a", url: POPOUT }),
      targetWith({ kind: "window", profileId: "b", url: GMAIL }),
    ]).toStrictEqual([
      { profileId: "a", appId: "gmail" },
      { profileId: "b", appId: "gmail" },
    ]);
  });

  it("names nothing for a window showing anything else: sign-in, another app, a blank page", () => {
    expect(
      [SIGN_IN, "https://calendar.google.com/", "about:blank", ""].map((url) =>
        targetWith({ kind: "window", profileId: "a", url })
      )
    ).toStrictEqual([undefined, undefined, undefined, undefined]);
  });

  it("names nothing while the front tab has no page, or Settings has the keys", () => {
    expect([
      targetWith({ kind: "tabs", tab: undefined }, true),
      targetWith({ kind: "settings" }),
    ]).toStrictEqual([undefined, undefined]);
  });
});

describe(createApplyZoom, () => {
  it("sets the profile's tabs and each window of the profile to its factor where it is, leaving other profiles' and Meru's own", () => {
    const steps: string[] = [];
    const apply = createApplyZoom({
      views: {
        applyZoom: (profileId) => steps.push(`tabs ${profileId}`),
        windowZoom: (profileId, url) =>
          url.startsWith(GMAIL) && profileId === "a" ? 1.25 : 1,
      },
      identify: registry().identify,
      pages: {
        ids: () => registered.map(([id]) => id),
        url: urlOf,
        setZoomFactor: (id, factor) => steps.push(`${id} ${factor}`),
      },
    });

    apply("a");

    expect(steps).toStrictEqual([
      "tabs a",
      `${POP_OUT} 1.25`,
      `${COMPOSE} 1.25`,
      `${POP_UP} 1`,
    ]);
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
    target: (from) => {
      steps.push(`target ${from ?? "focused"}`);

      return target;
    },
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
    zoom: async (change: ZoomChange, from?: number) => {
      await zoom(change, from);
    },
    steps,
    logs,
  };
};

describe(createZoom, () => {
  it("steps the target app's factor in its profile, then sets every page of that profile to what is stored", async () => {
    const { zoom, steps } = setup();

    await zoom("in");
    await zoom("reset", POP_OUT);

    expect(steps).toStrictEqual([
      "target focused",
      "set a calendar in",
      "apply a",
      `target ${POP_OUT}`,
      "set a calendar reset",
      "apply a",
    ]);
  });

  it("sets no page when the factor did not change", async () => {
    const { zoom, steps } = setup({ changes: false });

    await zoom("out");

    expect(steps).toStrictEqual(["target focused", "set a calendar out"]);
  });

  it("logs a factor that could not be kept, setting no page", async () => {
    const { zoom, steps, logs } = setup({ fails: true });

    await zoom("in");

    expect([steps, logs.map((line) => line.split(" ")[0])]).toStrictEqual([
      ["target focused", "set a calendar in"],
      ["zoom-save-failed"],
    ]);
  });
});
