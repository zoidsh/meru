import { describe, expect, it } from "vitest";

import { APPS } from "#core/apps.ts";
import { recordedLog } from "#core/log.fake.ts";
import { MEET_KEYS } from "#core/meet-call.ts";
import { gmailTab, newProfile } from "#core/state.ts";
import type { State } from "#core/state.ts";
import { tabKey } from "#core/tabs.ts";
import { createFakeDisplayAwake } from "#platform/display-awake.fake.ts";
import { createFakeGlobalShortcuts } from "#platform/global-shortcuts.fake.ts";

import { createMeetCall } from "./meet-call.ts";

const MEETING = "https://meet.google.com/abc-defg-hij";

/** Gmail, two Meet tabs and a Calendar tab, none with a page until a test gives one. */
const state: State = {
  version: 1,
  profiles: [
    {
      ...newProfile("p", "Default"),
      tabs: [
        gmailTab(),
        { id: "m1", app: "meet", url: MEETING, title: "" },
        { id: "m2", app: "meet", url: MEETING, title: "" },
        {
          id: "c",
          app: "calendar",
          url: "https://calendar.google.com/",
          title: "",
        },
      ],
      selectedTabId: "gmail",
    },
  ],
  selectedProfileId: "p",
};

const setup = (refused: readonly string[] = []) => {
  const pages = new Map<string, string>();
  const ran: { tab: string; expression: string }[] = [];
  const keys = createFakeGlobalShortcuts(refused);
  const awake = createFakeDisplayAwake();
  const { log, events } = recordedLog();
  const meet = createMeetCall({
    apps: APPS,
    state: () => state,
    pageUrl: (key) => pages.get(tabKey(key)),
    evaluate: (key, expression) => {
      ran.push({ tab: key.tabId, expression });

      return Promise.resolve();
    },
    shortcuts: keys.shortcuts,
    display: awake.display,
    log,
  });

  /** The tab's page is at `url`, or gone without one, as the views tell. */
  const page = (tabId: string, url?: string) => {
    const keyed = tabKey({ profileId: "p", tabId });

    if (url === undefined) {
      pages.delete(keyed);
    } else {
      pages.set(keyed, url);
    }

    meet.follow();
  };

  /** Which tab and which button each press clicked. */
  const clicked = () =>
    ran.map(({ tab, expression }) => [
      tab,
      expression.includes("[0]") ? "microphone" : "camera",
    ]);

  return { meet, keys, awake, events, page, clicked };
};

describe(createMeetCall, () => {
  it("holds nothing while no Meet tab has a page", () => {
    const { meet, keys, awake } = setup();

    meet.follow();

    expect(keys.held()).toStrictEqual([]);
    expect(awake.held()).toBe(0);
  });

  it("holds both keys and one blocker from a Meet page, its home included", () => {
    const { keys, awake, page } = setup();

    page("m1", "https://meet.google.com/");

    expect(keys.held()).toStrictEqual([MEET_KEYS.microphone, MEET_KEYS.camera]);
    expect(awake.held()).toBe(1);
  });

  it("keeps one blocker for two Meet tabs, the keys acting on the newer", () => {
    const { keys, awake, page, clicked } = setup();

    page("m2", MEETING);
    page("m1", MEETING);
    keys.press(MEET_KEYS.microphone);
    keys.press(MEET_KEYS.camera);

    expect(awake.held()).toBe(1);
    expect(clicked()).toStrictEqual([
      ["m1", "microphone"],
      ["m1", "camera"],
    ]);
  });

  it("acts on the tab whose own window took focus last", () => {
    const { meet, keys, page, clicked } = setup();

    page("m1", MEETING);
    page("m2", MEETING);
    meet.focused({ profileId: "p", tabId: "m1" });
    keys.press(MEET_KEYS.microphone);

    expect(clicked()).toStrictEqual([["m1", "microphone"]]);
  });

  it("counts another app's tab showing a Meet page", () => {
    const { keys, page, clicked } = setup();

    page("c", MEETING);
    keys.press(MEET_KEYS.camera);

    expect(clicked()).toStrictEqual([["c", "camera"]]);
  });

  it("releases both once the last Meet tab leaves Meet, sleeps or closes", () => {
    const { keys, awake, page, clicked } = setup();

    page("m1", MEETING);
    page("m2", MEETING);
    page("m2", "https://calendar.google.com/");
    keys.press(MEET_KEYS.microphone);

    expect(clicked()).toStrictEqual([["m1", "microphone"]]);
    expect(awake.held()).toBe(1);

    page("m1");

    expect(keys.held()).toStrictEqual([]);
    expect(awake.held()).toBe(0);
  });

  it("logs a key another app holds and still holds the rest", () => {
    const { keys, awake, events, page } = setup([MEET_KEYS.camera]);

    page("m1", MEETING);

    expect(keys.held()).toStrictEqual([MEET_KEYS.microphone]);
    expect(awake.held()).toBe(1);
    expect(events).toStrictEqual([
      {
        name: "global-shortcut-refused",
        fields: { accelerator: MEET_KEYS.camera },
      },
    ]);
  });

  it("releases both at quit and holds nothing after", () => {
    const { meet, keys, awake, page } = setup();

    page("m1", MEETING);
    meet.dispose();
    page("m2", MEETING);

    expect(keys.held()).toStrictEqual([]);
    expect(awake.held()).toBe(0);
  });
});
