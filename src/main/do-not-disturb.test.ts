import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { silentLog } from "#core/log.fake.ts";
import { DO_NOT_DISTURB_DURATIONS } from "#core/notification-gate.ts";
import { decodeState, newProfile } from "#core/state.ts";
import type { State } from "#core/state.ts";

import { COMMANDS } from "./commands.ts";
import type { CommandContext } from "./commands.ts";
import {
  DO_NOT_DISTURB_CHECK_MS,
  createDoNotDisturb,
  doNotDisturbItems,
} from "./do-not-disturb.ts";
import { createProfiles } from "./profiles.ts";
import { shellState } from "./shell-handlers.ts";

const START = new Date(2026, 10, 17, 14).getTime();
const MINUTE = 60_000;

const one: State = {
  version: 1,
  profiles: [newProfile("a", "Default")],
  selectedProfileId: "a",
};

const setup = (initial: State = one) => {
  const saved: State[] = [];
  let gate: Promise<undefined> | undefined;
  const profiles = createProfiles({
    initial,
    save: async (state) => {
      await gate;
      saved.push(state);
    },
    newId: () => "new",
    profileName: (n) => `Profile ${n}`,
    clearSession: () => Promise.resolve(),
    removePartitionFolder: () => Promise.resolve("missing"),
    now: Date.now,
    log: silentLog,
  });
  const doNotDisturb = createDoNotDisturb({
    profiles,
    now: () => new Date(),
    log: silentLog,
  });

  return {
    profiles,
    doNotDisturb,
    saved,
    /** Holds every save until the returned function is called. */
    holdSaves: () => {
      const held = Promise.withResolvers<undefined>();

      gate = held.promise;

      return () => {
        held.resolve(undefined);
      };
    },
  };
};

const duration = (id: string) => {
  const found = DO_NOT_DISTURB_DURATIONS.find(
    (candidate) => candidate.id === id
  );

  if (!found) {
    throw new Error(`No duration ${id}`);
  }

  return found;
};

describe(createDoNotDisturb, () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: START });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("switches itself off, saved, when its time ends while Meru runs", async () => {
    const { profiles, doNotDisturb, saved } = setup();

    await doNotDisturb.switchOn(duration("15m"));

    expect(doNotDisturb.current()).toStrictEqual({
      until: START + 15 * MINUTE,
    });

    await vi.advanceTimersByTimeAsync(15 * MINUTE - 1);

    expect(profiles.get().doNotDisturb).toBeDefined();

    await vi.advanceTimersByTimeAsync(1);

    expect(doNotDisturb.current()).toBeUndefined();
    expect(profiles.get()).not.toHaveProperty("doNotDisturb");
    expect(saved.at(-1)).not.toHaveProperty("doNotDisturb");
    doNotDisturb.dispose();
  });

  it("reads one that ended while Meru was closed as off, and writes nothing for it at launch", async () => {
    const { doNotDisturb, saved } = setup({
      ...one,
      doNotDisturb: { until: START - MINUTE },
    });

    expect(doNotDisturb.current()).toBeUndefined();

    await vi.advanceTimersByTimeAsync(60 * MINUTE);

    expect(saved).toStrictEqual([]);
    doNotDisturb.dispose();
  });

  it("carries on until its time after a restart", async () => {
    const { doNotDisturb, saved } = setup({
      ...one,
      doNotDisturb: { until: START + MINUTE },
    });

    expect(doNotDisturb.current()).toStrictEqual({ until: START + MINUTE });

    await vi.advanceTimersByTimeAsync(MINUTE);

    expect(doNotDisturb.current()).toBeUndefined();
    expect(saved).toHaveLength(1);
    doNotDisturb.dispose();
  });

  it("switches one off on waking when its time passed during sleep", async () => {
    const { profiles, doNotDisturb } = setup();

    await doNotDisturb.switchOn(duration("5m"));
    doNotDisturb.dispose();
    // The computer slept through the end, and the timer did not fire.
    vi.setSystemTime(START + 10 * MINUTE);
    doNotDisturb.resume();
    await vi.advanceTimersByTimeAsync(0);

    expect(profiles.get()).not.toHaveProperty("doNotDisturb");
    doNotDisturb.dispose();
  });

  it("never undoes a switch the person makes as its end comes", async () => {
    const { profiles, doNotDisturb, holdSaves } = setup();

    await doNotDisturb.switchOn(duration("5m"));
    await vi.advanceTimersByTimeAsync(5 * MINUTE - 1);

    // Switched on again a moment before the end, its write still in flight
    // as the timer for the old end fires.
    const release = holdSaves();
    const switching = doNotDisturb.switchOn(duration("15m"));

    await vi.advanceTimersByTimeAsync(1);
    release();
    await switching;
    await vi.advanceTimersByTimeAsync(0);

    expect(profiles.get().doNotDisturb).toStrictEqual({
      until: START + 5 * MINUTE - 1 + 15 * MINUTE,
    });
    doNotDisturb.dispose();
  });

  it("switches itself off, saved, within a minute of the clock set forward past its end", async () => {
    const { profiles, doNotDisturb, saved } = setup();

    await doNotDisturb.switchOn(duration("1h"));
    vi.setSystemTime(START + 61 * MINUTE);

    expect(profiles.get().doNotDisturb).toStrictEqual({
      until: START + 60 * MINUTE,
    });

    await vi.advanceTimersByTimeAsync(DO_NOT_DISTURB_CHECK_MS);

    expect(profiles.get()).not.toHaveProperty("doNotDisturb");
    expect(saved.at(-1)).not.toHaveProperty("doNotDisturb");
    doNotDisturb.dispose();
  });

  it("holds until the same instant after the clock is set back, checking each minute meanwhile", async () => {
    const { profiles, doNotDisturb } = setup();

    await doNotDisturb.switchOn(duration("1h"));
    vi.setSystemTime(START - 60 * MINUTE);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);

    expect(profiles.get().doNotDisturb).toStrictEqual({
      until: START + 60 * MINUTE,
    });
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(60 * MINUTE);

    expect(profiles.get()).not.toHaveProperty("doNotDisturb");
    expect(vi.getTimerCount()).toBe(0);
    doNotDisturb.dispose();
  });

  it("never ends early across the minutes before its end, writing nothing", async () => {
    const { profiles, doNotDisturb, saved } = setup();

    await doNotDisturb.switchOn(duration("15m"));

    const writes = saved.length;

    await vi.advanceTimersByTimeAsync(10 * MINUTE);

    expect(profiles.get().doNotDisturb).toStrictEqual({
      until: START + 15 * MINUTE,
    });
    expect(saved).toHaveLength(writes);
    doNotDisturb.dispose();
  });

  it("sets no timer while off, ended or until turned off", async () => {
    const { doNotDisturb } = setup({
      ...one,
      doNotDisturb: { until: START - MINUTE },
    });

    expect(vi.getTimerCount()).toBe(0);

    await doNotDisturb.switchOn(duration("untilOff"));

    expect(vi.getTimerCount()).toBe(0);

    await doNotDisturb.switchOff();

    expect(vi.getTimerCount()).toBe(0);
    doNotDisturb.dispose();
  });

  it("never ends one until turned off", async () => {
    const { doNotDisturb } = setup();

    await doNotDisturb.switchOn(duration("untilOff"));
    await vi.advanceTimersByTimeAsync(30 * 24 * 60 * MINUTE);

    expect(doNotDisturb.current()).toStrictEqual({ until: null });

    await doNotDisturb.switchOff();

    expect(doNotDisturb.current()).toBeUndefined();
    doNotDisturb.dispose();
  });

  it("waits out an end further off than a timer can wait, without ending early", async () => {
    const farOff = START + 40 * 24 * 60 * MINUTE;
    const { profiles, doNotDisturb } = setup({
      ...one,
      doNotDisturb: { until: farOff },
    });

    // The clock is moved rather than every minute's check run, which under
    // a loaded suite outlasts the test's timeout. A timer asked to wait past
    // what `setTimeout` holds would fire at once and arm again without end.
    await vi.advanceTimersByTimeAsync(MINUTE);
    vi.setSystemTime(START + 30 * 24 * 60 * MINUTE);
    await vi.advanceTimersByTimeAsync(MINUTE);

    expect(profiles.get().doNotDisturb).toStrictEqual({ until: farOff });

    vi.setSystemTime(farOff);
    await vi.advanceTimersByTimeAsync(MINUTE);

    // Forgotten by the timer, not only read as ended.
    expect(profiles.get().doNotDisturb).toBeUndefined();
    expect(doNotDisturb.current()).toBeUndefined();
    doNotDisturb.dispose();
  });
});

const labels = (
  context: Partial<CommandContext>,
  now = new Date(2026, 10, 17, 9).getTime()
) =>
  doNotDisturbItems(
    COMMANDS,
    {
      state: one,
      ownWindow: undefined,
      settingsFocused: false,
      settingsHistory: undefined,
      doNotDisturb: undefined,
      can: () => true,
      canUpdate: true,
      navigation: null,
      inboxOpen: false,
      downloadsOpen: false,
      openAppOpen: false,
      savedSearchesOpen: false,
      sidebarShown: false,
      canReopen: false,
      gmailReady: true,
      selectedTabAsleep: false,
      findable: false,
      canFindAgain: false,
      bookmarked: undefined,
      zoomable: false,
      search: undefined,
      ...context,
    },
    "en-GB",
    () => false,
    now
  ).map((item) => ("label" in item ? item.label : "—"));

describe(doNotDisturbItems, () => {
  const DURATIONS = [
    "Until Turned Off",
    "For 5 Minutes",
    "For 10 Minutes",
    "For 15 Minutes",
    "For 30 Minutes",
    "For 1 Hour",
    "For 2 Hours",
    "For 4 Hours",
    "For 8 Hours",
    "For 12 Hours",
    // Node's English puts a narrow space before AM.
    expect.stringMatching(/^Until Tomorrow, 8:00\sAM$/u),
  ];

  it("offers the durations while off", () => {
    expect(labels({})).toStrictEqual(DURATIONS);
  });

  it("says until when while on, in the app's language, then offers to turn it off", () => {
    expect([
      labels({
        doNotDisturb: { until: new Date(2026, 10, 17, 14, 30).getTime() },
      }),
      labels({
        doNotDisturb: { until: new Date(2026, 10, 18, 8).getTime() },
      }),
      labels({ doNotDisturb: { until: null } }),
    ]).toStrictEqual([
      ["On Until 14:30", "Turn Off", "—", ...DURATIONS],
      ["On Until Tomorrow, 8:00", "Turn Off", "—", ...DURATIONS],
      ["On Until Turned Off", "Turn Off", "—", ...DURATIONS],
    ]);
  });
});

/** Ends past the last moment a Date holds. */
const NO_DATE = [1e300, 8.64e15 + 1];

describe("an end no date holds", () => {
  it("never reaches the menu's or the tooltip's time formatter", () => {
    const formatter = vi.spyOn(Intl, "DateTimeFormat");

    for (const until of NO_DATE) {
      const decoded = decodeState({
        ...one,
        profiles: [{ id: "a", name: "Default" }],
        doNotDisturb: { until },
      });

      if (decoded.kind !== "read") {
        throw new Error(decoded.kind);
      }

      const { doNotDisturb } = setup(decoded.value);
      const current = doNotDisturb.current();

      expect(current).toBeUndefined();
      expect(labels({ doNotDisturb: current })[0]).toBe("Until Turned Off");
      expect(
        shellState(
          decoded.value,
          () => ({ kind: "live" }),
          {
            selectedAsleep: false,
            inWindow: () => false,
            panes: null,
            handles: [],
          },
          undefined,
          () => ({ status: "unknown", unreadCount: null }),
          current,
          {
            open: false,
            profiles: [],
            rows: [],
            senderIcons: null,
            notice: null,
          },
          {
            language: "en",
            applicationMenu: { requests: 0 },
            pro: {
              trialChoice: false,
              firstProfile: null,
              trialFooterDays: null,
              licenseRequest: false,
              standing: {
                status: "licensed",
                unconfirmedReason: null,
                trialDaysLeft: null,
                downgradePending: false,
                hasLicenseKey: true,
              },
            },
            sidebar: {
              state: "hidden",
              showWindows: true,
              showLinksMark: true,
              gmailUnreadBadge: "always",
            },
            appearance: {
              tint: true,
              buttons: {
                sidebar: true,
                newTab: true,
                unifiedInbox: true,
                savedSearches: true,
                downloads: true,
                doNotDisturb: true,
                outOfOffice: false,
              },
            },
            titlebarApps: { apps: [], display: "auto", placement: "auto" },
            shortcuts: {},
            ariaShortcuts: {},
            navigation: null,
            windows: [],
            downloads: {
              open: false,
              window: null,
              button: { kind: "plain" },
              rows: [],
            },
            screenPicker: null,
          },
          []
        ).doNotDisturb
      ).toStrictEqual({ on: false, until: null });
      doNotDisturb.dispose();
    }

    // One formatter for each menu, Until Tomorrow's own 8:00.
    expect(formatter).toHaveBeenCalledTimes(NO_DATE.length);

    // The spy sees the formatter an end in range does reach.
    labels({ doNotDisturb: { until: START } });

    expect(formatter).toHaveBeenCalledTimes(NO_DATE.length + 2);
    formatter.mockRestore();
  });
});
