import { describe, expect, it } from "vitest";

import { APPS } from "#core/apps.ts";
import { CAPABILITIES } from "#core/entitlement.ts";
import type { Capability } from "#core/entitlement.ts";
import { recordInto, silentLog } from "#core/log.fake.ts";
import { createInitialSettings } from "#core/settings.ts";
import { createInitialState, decodeState, newProfile } from "#core/state.ts";
import type { State, Tab } from "#core/state.ts";

import { createProfiles } from "./profiles.ts";
import { createSettingsStore, openAppsInOf } from "./settings.ts";

const two: State = {
  version: 1,
  profiles: [newProfile("a", "Default"), newProfile("b", "Profile 2")],
  selectedProfileId: "b",
};

const describeState = (state: State) =>
  `${state.profiles.map((profile) => profile.id).join(",")} to clear [${(state.profilesToClear ?? []).join(",")}]`;

/**
 * Profiles over fakes that record each step in one log, in order, and fail
 * at the step named.
 */
const setup = ({
  initial = two,
  failSave = false,
  failView = false,
  failClear = [],
  folders = {},
  now = 0,
}: {
  initial?: State;
  /** What the clock reads, in milliseconds since the epoch. */
  now?: number;
  failSave?: boolean;
  failView?: boolean;
  /** Partitions whose clear fails. */
  failClear?: string[];
  /** What deleting each folder under `Partitions` comes to; `deleted` when absent. */
  folders?: Record<string, "deleted" | "missing" | "refused" | "fails">;
} = {}) => {
  const steps: string[] = [];
  const logs: string[] = [];
  const saved: State[] = [];
  let ids = 0;

  const profiles = createProfiles({
    initial,
    save: (state) => {
      steps.push(`save ${describeState(state)}`);
      saved.push(state);

      return failSave
        ? Promise.reject(new Error("disk full"))
        : Promise.resolve();
    },
    newId: () => {
      ids += 1;

      return `new-${ids}`;
    },
    profileName: (n) => `Profile ${n}`,
    clearSession: (partition) => {
      steps.push(`clear ${partition}`);

      return failClear.includes(partition)
        ? Promise.reject(new Error("locked"))
        : Promise.resolve();
    },
    removePartitionFolder: (name) => {
      steps.push(`delete ${name}`);

      const outcome = folders[name] ?? "deleted";

      return outcome === "fails"
        ? Promise.reject(Object.assign(new Error("busy"), { code: "EBUSY" }))
        : Promise.resolve(outcome);
    },
    now: () => now,
    log: recordInto(logs, {
      // oxlint-disable-next-line no-use-before-define -- read once a line is logged
      profiles: () => profiles.get().profiles,
    }),
  });

  // Stands in for the view manager, which closes a removed profile's view.
  profiles.onChange((state) => {
    steps.push(
      `views ${state.profiles.map((profile) => profile.id).join(",")}`
    );

    if (failView) {
      throw new Error("view gone wrong");
    }
  });

  return { profiles, steps, logs, saved };
};

describe(createProfiles, () => {
  it("adds a profile with a new id, the next name and the first colour no profile has, selected, saved before it shows", async () => {
    const { profiles, steps, logs } = setup();

    await expect(profiles.add()).resolves.toBe("new-1");
    // The count is the one after the change.
    expect(logs).toStrictEqual([
      'profile-added profile="profile 3" profiles=3',
    ]);

    expect(profiles.get().profiles.at(-1)).toStrictEqual({
      ...newProfile("new-1", "Profile 3"),
      color: "green",
    });
    expect(profiles.get().selectedProfileId).toBe("new-1");
    expect(steps).toStrictEqual([
      "save a,b,new-1 to clear []",
      "views a,b,new-1",
    ]);
  });

  it("moves a profile and stores a colour, saved, and writes nothing for an unknown one", async () => {
    const { profiles, steps } = setup();

    const results = [
      await profiles.move("b", 0),
      await profiles.setColor("a", "violet"),
      await profiles.setColor("gone", "violet"),
      await profiles.move("gone", 0),
    ];

    expect(results).toStrictEqual([true, true, false, false]);
    expect(
      profiles.get().profiles.map((profile) => [profile.id, profile.color])
    ).toStrictEqual([
      ["b", "orange"],
      ["a", "violet"],
    ]);
    expect(steps.filter((step) => step.startsWith("save"))).toHaveLength(2);
  });

  it("settles only once every change asked for before has been written", async () => {
    const { profiles, steps } = setup();
    const changes = [profiles.select("a"), profiles.add()];

    await profiles.settled();
    steps.push("settled");
    await Promise.all(changes);

    expect(steps.at(-1)).toBe("settled");
    expect(steps.filter((step) => step.startsWith("save"))).toHaveLength(2);
  });

  it("selects another listed profile, and writes nothing for the selected one or an unknown one", async () => {
    const { profiles, steps } = setup();

    await expect(profiles.select("a")).resolves.toBeTruthy();
    await expect(profiles.select("a")).resolves.toBeFalsy();
    await expect(profiles.select("missing")).resolves.toBeFalsy();

    expect(profiles.get().selectedProfileId).toBe("a");
    expect(steps).toStrictEqual(["save a,b to clear []", "views a,b"]);
  });

  it("saves a profile's inbox as tabbed once, and writes nothing when the page says the same again", async () => {
    const { profiles, saved } = setup();

    await expect(profiles.setTabbedInbox("a", true)).resolves.toBeTruthy();
    await expect(profiles.setTabbedInbox("a", true)).resolves.toBeFalsy();
    await expect(profiles.setTabbedInbox("missing", true)).resolves.toBeFalsy();

    expect(saved).toHaveLength(1);
    expect(saved[0]?.profiles[0]).toMatchObject({ tabbedInbox: true });
  });

  it("removes a profile by saving it onto the list, closing its view and clearing its data, keeping it listed for its folder to go at the next launch", async () => {
    const { profiles, steps, logs } = setup();

    await expect(profiles.remove("b")).resolves.toBeTruthy();

    expect(profiles.get()).toStrictEqual({
      ...two,
      profiles: [newProfile("a", "Default")],
      selectedProfileId: "a",
      profilesToClear: ["b"],
    });
    expect(steps).toStrictEqual([
      "save a to clear [b]",
      "views a",
      "clear persist:b",
    ]);
    expect(logs).toStrictEqual(["profile-removed place=2 profiles=1"]);
  });

  it("takes a removed profile whose id names no folder Meru may delete off the list once its data is cleared", async () => {
    const { profiles, steps } = setup({
      initial: {
        ...two,
        profiles: [newProfile("a", "Default"), newProfile("B/c", "Odd")],
      },
    });

    await profiles.remove("B/c");

    expect(steps).toStrictEqual([
      "save a to clear [B/c]",
      "views a",
      "clear persist:B/c",
      "save a to clear []",
      "views a",
    ]);
  });

  it("never clears the data of an id an unreadable entry still holds when a readable profile of that id is removed", async () => {
    const decoded = decodeState({
      version: 1,
      profiles: [
        { id: "a", name: "A" },
        { id: "a", name: 5 },
        { id: "b", name: "B" },
      ],
      selectedProfileId: "b",
    });

    if (decoded.kind !== "read") {
      throw new Error(decoded.kind);
    }

    const { profiles, steps, logs } = setup({ initial: decoded.value });

    await expect(profiles.remove("a")).resolves.toBeTruthy();

    expect(steps).not.toContain("clear persist:a");
    expect(profiles.get().profilesToClear).toStrictEqual([]);
    expect(logs).toStrictEqual([
      "profile-removed place=1 profiles=1",
      'profile-data-kept profile="a removed profile"',
    ]);
  });

  it("refuses to remove the last profile and touches nothing", async () => {
    const { profiles, steps } = setup();

    await profiles.remove("b");
    steps.length = 0;

    await expect(profiles.remove("a")).resolves.toBeFalsy();
    expect(profiles.get().profiles).toHaveLength(1);
    expect(steps).toStrictEqual([]);
  });

  it("keeps the profile listed and its data whole when the save fails", async () => {
    const { profiles, steps } = setup({ failSave: true });

    await expect(profiles.remove("b")).rejects.toThrow("disk full");

    expect(profiles.get()).toStrictEqual(two);
    expect(steps).toStrictEqual(["save a to clear [b]"]);
  });

  it("still clears the data, and logs, when closing the view fails", async () => {
    const { profiles, steps, logs } = setup({ failView: true });

    await expect(profiles.remove("b")).resolves.toBeTruthy();

    expect(steps).toContain("clear persist:b");
    expect(logs).toContain('profiles-listener-failed error="view gone wrong"');
  });

  it("keeps a profile whose clear fails on the list, and logs it", async () => {
    const { profiles, logs } = setup({ failClear: ["persist:b"] });

    await expect(profiles.remove("b")).resolves.toBeTruthy();

    expect(profiles.get().profiles).toStrictEqual([newProfile("a", "Default")]);
    expect(profiles.get().profilesToClear).toStrictEqual(["b"]);
    expect(logs).toStrictEqual([
      "profile-removed place=2 profiles=1",
      "profile-data-clear-failed error=locked",
    ]);
  });

  it("applies changes one at a time, in the order asked", async () => {
    const { profiles, steps } = setup();

    await Promise.all([
      profiles.add(),
      profiles.select("a"),
      profiles.remove("b"),
    ]);

    expect(steps.filter((step) => !step.startsWith("views"))).toStrictEqual([
      "save a,b,new-1 to clear []",
      "save a,b,new-1 to clear []",
      "save a,new-1 to clear [b]",
      "clear persist:b",
    ]);
    expect(profiles.get().selectedProfileId).toBe("a");
  });
});

/** Two profiles, with removals whose leftovers are still to go. */
const leftOver = (profilesToClear: string[]): State => ({
  ...two,
  profilesToClear,
});

describe("finishing removals at launch", () => {
  it("deletes each removed profile's folder and empties the list, creating no session of theirs", async () => {
    const { profiles, steps } = setup({ initial: leftOver(["x", "y"]) });

    await profiles.finishRemovals();

    expect(steps).toStrictEqual([
      "delete x",
      "delete y",
      "save a,b to clear []",
      "views a,b",
    ]);
  });

  it("counts a folder that is not there as gone", async () => {
    const { profiles, steps } = setup({
      initial: leftOver(["x"]),
      folders: { x: "missing" },
    });

    await profiles.finishRemovals();

    expect(steps).not.toContain("clear persist:x");
    expect(profiles.get().profilesToClear).toStrictEqual([]);
  });

  it("clears the session of a profile whose folder will not go, after every delete, keeps it for the next launch, and logs it without a path", async () => {
    const { profiles, steps, logs } = setup({
      initial: leftOver(["x", "y"]),
      folders: { x: "fails" },
    });

    await profiles.finishRemovals();

    expect(steps.filter((step) => !step.startsWith("views"))).toStrictEqual([
      "delete x",
      "delete y",
      "save a,b to clear [x]",
      "clear persist:x",
    ]);
    expect(profiles.get().profilesToClear).toStrictEqual(["x"]);
    expect(logs).toStrictEqual([
      'profile-folder-delete-failed profile="a removed profile" code=EBUSY',
    ]);
  });

  it("takes a profile whose folder is refused, as a link to another profile's, off the list and clears nothing through it", async () => {
    const { profiles, steps, logs } = setup({
      initial: leftOver(["x"]),
      folders: { x: "refused" },
    });

    await profiles.finishRemovals();

    expect(steps.filter((step) => !step.startsWith("views"))).toStrictEqual([
      "delete x",
      "save a,b to clear []",
    ]);
    expect(logs).toStrictEqual([
      'profile-folder-refused profile="a removed profile"',
    ]);
  });

  it("deletes no folder for an id of a shape no partition folder of Meru's has, and clears its session as before", async () => {
    const { profiles, steps } = setup({ initial: leftOver(["../x", "Y"]) });

    await profiles.finishRemovals();

    expect(steps).toStrictEqual([
      "clear persist:../x",
      "clear persist:Y",
      "save a,b to clear []",
      "views a,b",
    ]);
  });

  it("keeps on the list, and logs, a profile whose clear fails again", async () => {
    const { profiles, logs } = setup({
      initial: leftOver(["../x", "../y"]),
      failClear: ["persist:../y"],
    });

    await profiles.finishRemovals();

    expect(profiles.get().profilesToClear).toStrictEqual(["../y"]);
    expect(logs).toStrictEqual(["profile-data-clear-failed error=locked"]);
  });

  it("never deletes or clears an id that is still listed as a profile, in any case, and drops it from the list with a log line", async () => {
    const { profiles, steps, logs } = setup({
      initial: leftOver(["b", "B", "x"]),
    });

    await profiles.finishRemovals();

    expect(steps.filter((step) => !step.startsWith("views"))).toStrictEqual([
      "save a,b to clear [x]",
      "delete x",
      "save a,b to clear []",
    ]);
    expect(profiles.get().profilesToClear).toStrictEqual([]);
    expect(logs).toStrictEqual([
      'profile-data-kept profile="profile 2"',
      'profile-data-kept profile="a removed profile"',
    ]);
  });

  it("never deletes the folder of an id an unreadable entry holds", async () => {
    const decoded = decodeState({
      ...leftOver(["x", "y"]),
      profiles: [...two.profiles, { id: "x", name: 5 }],
    });

    if (decoded.kind !== "read") {
      throw new Error(decoded.kind);
    }

    const { profiles, steps } = setup({ initial: decoded.value });

    await profiles.finishRemovals();

    expect(steps).not.toContain("delete x");
    expect(steps).not.toContain("clear persist:x");
    expect(steps).toContain("delete y");
  });

  it("deletes no folder while an unreadable entry has no id to read, which could be any of theirs, and clears and forgets the id as before", async () => {
    const decoded = decodeState({
      ...leftOver(["x"]),
      profiles: [...two.profiles, { name: "No id" }],
    });

    if (decoded.kind !== "read") {
      throw new Error(decoded.kind);
    }

    const { profiles, steps } = setup({ initial: decoded.value });

    await profiles.finishRemovals();

    expect(steps.filter((step) => !step.startsWith("views"))).toStrictEqual([
      "clear persist:x",
      "save a,b to clear []",
    ]);
  });

  it("deletes no folder while a listed profile's id is not its folder's name, as `work.`, and clears and forgets the removed one as before", async () => {
    const { profiles, steps } = setup({
      initial: {
        ...leftOver(["work"]),
        profiles: [newProfile("a", "A"), newProfile("work.", "Odd")],
      },
    });

    await profiles.finishRemovals();

    expect(steps.filter((step) => !step.startsWith("views"))).toStrictEqual([
      "clear persist:work",
      "save a,work. to clear []",
    ]);
  });

  it("forgets a profile removed while folders may not go once its clear succeeds, so no later launch clears it again", async () => {
    const { profiles, steps } = setup({
      initial: {
        ...two,
        profiles: [...two.profiles, newProfile("work/", "Odd")],
      },
    });

    await profiles.remove("b");

    expect(steps.filter((step) => !step.startsWith("views"))).toStrictEqual([
      "save a,work/ to clear [b]",
      "clear persist:b",
      "save a,work/ to clear []",
    ]);
  });

  it("deletes nothing from a state file that was set aside, which starts with no list", async () => {
    const { profiles, steps } = setup({
      initial: createInitialState(() => "fresh"),
    });

    await profiles.finishRemovals();

    expect(steps).toStrictEqual([]);
  });

  it("does nothing when nothing is left to go", async () => {
    const { profiles, steps } = setup();

    await profiles.finishRemovals();

    expect(steps).toStrictEqual([]);
  });
});

describe("Do Not Disturb in the profiles' state", () => {
  it("saves it switched on and off", async () => {
    const { profiles, saved } = setup();

    await profiles.switchDoNotDisturb(5000);
    await profiles.switchDoNotDisturb(null);
    await profiles.switchDoNotDisturb(undefined);

    expect(saved.map((state) => state.doNotDisturb)).toStrictEqual([
      { until: 5000 },
      { until: null },
      undefined,
    ]);
  });

  it("drops one that has ended with the next write, which is not its own", async () => {
    const { profiles, steps, saved } = setup({
      initial: { ...two, doNotDisturb: { until: 1000 } },
      now: 2000,
    });

    expect(steps).toStrictEqual([]);
    expect(profiles.get().doNotDisturb).toStrictEqual({ until: 1000 });

    await profiles.select("a");

    expect(saved[0]).not.toHaveProperty("doNotDisturb");
    expect(profiles.get()).not.toHaveProperty("doNotDisturb");
  });

  it("keeps one that has not ended through other writes", async () => {
    const { profiles, saved } = setup({
      initial: { ...two, doNotDisturb: { until: 3000 } },
      now: 2000,
    });

    await profiles.select("a");

    expect(saved[0]?.doNotDisturb).toStrictEqual({ until: 3000 });
  });
});

/** Profiles whose run lacks `refused` until `license`. */
const setupGated = (
  initial: State,
  refused: Capability | readonly Capability[]
) => {
  let granted = false;
  const saved: State[] = [];
  const heard: State[] = [];
  const profiles = createProfiles({
    initial,
    save: (state) => {
      saved.push(state);

      return Promise.resolve();
    },
    newId: () => "new",
    profileName: (n) => `Profile ${n}`,
    clearSession: () => Promise.resolve(),
    removePartitionFolder: () => Promise.resolve("missing"),
    now: () => 2000,
    log: silentLog,
    can: (capability) =>
      capability === "profiles" ||
      granted ||
      ![refused].flat().includes(capability),
  });

  profiles.onChange((state) => heard.push(state));

  return {
    profiles,
    saved,
    heard,
    license: () => {
      granted = true;
      profiles.recheck();
    },
  };
};

describe("Do Not Disturb without Meru Pro", () => {
  it("holds none, switches none, and writes the stored one back as found, ended or not", async () => {
    const { profiles, saved } = setupGated(
      { ...two, doNotDisturb: { until: null, later: "kept" } },
      "notificationGates"
    );
    const ended = setupGated(
      { ...two, doNotDisturb: { until: 1000 } },
      "notificationGates"
    );

    const read = profiles.get();
    const switched = await Promise.allSettled([
      profiles.switchDoNotDisturb(5000),
      profiles.switchDoNotDisturb(undefined),
    ]);

    await profiles.select("a");
    await ended.profiles.select("a");

    expect([
      read.doNotDisturb,
      switched.map((result) => result.status),
      saved.map((state) => state.doNotDisturb),
      ended.saved.map((state) => state.doNotDisturb),
      await ended.profiles.forgetEndedDoNotDisturb(),
    ]).toStrictEqual([
      undefined,
      ["rejected", "rejected"],
      [{ until: null, later: "kept" }],
      [{ until: 1000 }],
      false,
    ]);
  });

  it("brings the stored one back at once with a license, and tells every listener", () => {
    const { profiles, heard, license } = setupGated(
      { ...two, doNotDisturb: { until: null } },
      "notificationGates"
    );

    license();

    expect([profiles.get().doNotDisturb, heard.length]).toStrictEqual([
      { until: null },
      1,
    ]);
  });
});

describe("label colors without Meru Pro", () => {
  const withColors: State = {
    ...two,
    profiles: two.profiles.map((profile) => ({
      ...profile,
      labelColors: [
        { id: "c", label: "Work", color: "#d93025", textColor: "auto" },
      ],
    })),
  };

  it("lists none, changes none, and writes each stored list back as found", async () => {
    const { profiles, saved } = setupGated(withColors, "labelColors");

    const read = profiles.get().profiles.map((profile) => profile.labelColors);
    const changed = await Promise.allSettled([
      profiles.addLabelColor("a"),
      profiles.updateLabelColor("a", "c", { color: "#000000" }),
      profiles.removeLabelColor("a", "c"),
    ]);

    await profiles.select("a");

    expect([
      read,
      changed.map((result) => result.status),
      saved.map((state) => state.profiles.map((p) => p.labelColors)),
    ]).toStrictEqual([
      [[], []],
      ["rejected", "rejected", "rejected"],
      [withColors.profiles.map((profile) => profile.labelColors)],
    ]);
  });

  it("brings them back at once with a license, and tells every listener", () => {
    const { profiles, heard, license } = setupGated(withColors, "labelColors");

    license();

    expect([
      profiles.get().profiles.map((profile) => profile.labelColors),
      heard.length,
    ]).toStrictEqual([withColors.profiles.map((p) => p.labelColors), 1]);
  });
});

/** `two` with the first profile's Google app buttons stored as `list`. */
const listed = (list: unknown): State => ({
  ...two,
  profiles: two.profiles.map((profile) =>
    profile.id === "a" ? { ...profile, titlebarApps: list } : profile
  ),
});

describe("Google app buttons", () => {
  it("writes each add, move and remove, keeping Gmail and ids it does not know where they are, and writes nothing that changes nothing", async () => {
    const { profiles, saved } = setup({
      initial: listed(["calendar", "wave", "gmail"]),
    });

    const results = [
      await profiles.addTitlebarApp("a", "drive"),
      await profiles.addTitlebarApp("a", "drive"),
      await profiles.moveTitlebarApp("a", "drive", 0),
      await profiles.removeTitlebarApp("a", "calendar"),
      await profiles.removeTitlebarApp("a", "gmail"),
      await profiles.addTitlebarApp("b", "meet"),
    ];

    expect([
      results,
      saved.map((state) =>
        state.profiles.map((profile) => profile.titlebarApps)
      ),
    ]).toStrictEqual([
      [true, false, true, true, false, true],
      [
        [["calendar", "wave", "gmail", "drive"], undefined],
        [["drive", "wave", "gmail", "calendar"], undefined],
        [["drive", "wave", "gmail"], undefined],
        [["drive", "wave", "gmail"], ["meet"]],
      ],
    ]);
  });

  it("lists none without Meru Pro, changes none, writes each stored list back as found, and brings them back with a license", async () => {
    const stored = listed(["calendar", "wave"]);
    const { profiles, saved, heard, license } = setupGated(
      stored,
      "workspaceApps"
    );

    const read = profiles.get().profiles.map((profile) => profile.titlebarApps);
    const changed = await Promise.allSettled([
      profiles.addTitlebarApp("a", "drive"),
      profiles.moveTitlebarApp("a", "calendar", 0),
      profiles.removeTitlebarApp("a", "calendar"),
    ]);

    await profiles.select("a");
    license();

    expect([
      read,
      changed.map((result) => result.status),
      saved.map((state) => state.profiles.map((p) => p.titlebarApps)),
      profiles.get().profiles.map((profile) => profile.titlebarApps),
      heard.length,
    ]).toStrictEqual([
      [[], undefined],
      ["rejected", "rejected", "rejected"],
      [[["calendar", "wave"], undefined]],
      [["calendar", "wave"], undefined],
      2,
    ]);
  });
});

describe("zoom", () => {
  it("writes each step of an app's zoom in its profile, one after another, and nothing that changes nothing", async () => {
    const { profiles, saved } = setup();

    const results = await Promise.all([
      profiles.setZoom("a", "calendar", "in"),
      profiles.setZoom("a", "calendar", "in"),
      profiles.setZoom("b", "gmail", "out"),
      profiles.setZoom("a", "calendar", "reset"),
      profiles.setZoom("a", "calendar", "reset"),
    ]);

    expect([
      results,
      saved.map((state) => state.profiles.map((profile) => profile.zoom)),
    ]).toStrictEqual([
      [true, true, true, true, false],
      [
        [{ calendar: 1.1 }, undefined],
        [{ calendar: 1.25 }, undefined],
        [{ calendar: 1.25 }, { gmail: 0.9 }],
        [undefined, { gmail: 0.9 }],
      ],
    ]);
  });

  it("zooms Gmail's tab on the free version, every gate shut", async () => {
    const { profiles, saved } = setupGated(two, CAPABILITIES);

    await expect(profiles.setZoom("b", "gmail", "in")).resolves.toBeTruthy();
    expect(
      saved.map((state) => state.profiles.map((p) => p.zoom))
    ).toStrictEqual([[undefined, { gmail: 1.1 }]]);
  });
});

describe("saved searches without Meru Pro", () => {
  const withSearches: State = {
    ...two,
    profiles: two.profiles.map((profile) => ({
      ...profile,
      savedSearches: [{ id: "s", query: "is:starred" }],
    })),
  };

  it("lists none, changes none, and writes each stored list back as found", async () => {
    const { profiles, saved } = setupGated(withSearches, "savedSearches");

    const read = profiles
      .get()
      .profiles.map((profile) => profile.savedSearches);
    const changed = await Promise.allSettled([
      profiles.addSavedSearch("a", "is:unread"),
      profiles.renameSavedSearch("a", "s", "Starred"),
      profiles.removeSavedSearch("a", "s"),
    ]);

    await profiles.select("a");

    expect([
      read,
      changed.map((result) => result.status),
      saved.map((state) => state.profiles.map((p) => p.savedSearches)),
    ]).toStrictEqual([
      [[], []],
      ["rejected", "rejected", "rejected"],
      [withSearches.profiles.map((profile) => profile.savedSearches)],
    ]);
  });

  it("brings them back at once with a license", () => {
    const { profiles, license } = setupGated(withSearches, "savedSearches");

    license();

    expect(
      profiles.get().profiles.map((profile) => profile.savedSearches)
    ).toStrictEqual(withSearches.profiles.map((p) => p.savedSearches));
  });
});

const mark = (id: string) => ({
  id,
  url: `https://docs.google.com/${id}`,
  title: id,
  app: "docs",
});
const search = (id: string) => ({ id, query: `label:${id}` });
const idsOf = (list: unknown) => (list as { id: string }[]).map(({ id }) => id);

describe("moving saved searches and bookmarks", () => {
  // `a` asleep and `c` disabled, so a move is shown to need neither awake.
  const three: State = {
    version: 1,
    profiles: [
      {
        ...newProfile("a", "Default"),
        asleep: true,
        bookmarks: [mark("x"), mark("y"), mark("z")],
        savedSearches: [search("x"), search("y"), search("z")],
      },
      {
        ...newProfile("b", "Profile 2"),
        bookmarks: [mark("x"), mark("y")],
        savedSearches: [search("x"), search("y")],
      },
      {
        ...newProfile("c", "Profile 3"),
        disabled: true,
        bookmarks: [mark("x"), mark("y")],
        savedSearches: [search("x"), search("y")],
      },
    ],
    selectedProfileId: "b",
  };

  it("writes each move once, each profile's list alone, a sleeping or disabled one's too, and nothing for a move that changes nothing", async () => {
    const { profiles, saved } = setup({ initial: three });

    const results = [
      await profiles.moveBookmark("a", "z", 0),
      await profiles.moveSavedSearch("a", "x", 2),
      await profiles.moveBookmark("c", "y", 0),
      await profiles.moveSavedSearch("c", "y", 0),
      await profiles.moveBookmark("b", "x", 0),
      await profiles.moveSavedSearch("b", "x", 5),
    ];

    expect([
      results,
      saved.map((state) =>
        state.profiles.map((profile) => [
          idsOf(profile.bookmarks),
          idsOf(profile.savedSearches),
        ])
      ),
    ]).toStrictEqual([
      [true, true, true, true, false, false],
      [
        [
          [
            ["z", "x", "y"],
            ["x", "y", "z"],
          ],
          [
            ["x", "y"],
            ["x", "y"],
          ],
          [
            ["x", "y"],
            ["x", "y"],
          ],
        ],
        [
          [
            ["z", "x", "y"],
            ["y", "z", "x"],
          ],
          [
            ["x", "y"],
            ["x", "y"],
          ],
          [
            ["x", "y"],
            ["x", "y"],
          ],
        ],
        [
          [
            ["z", "x", "y"],
            ["y", "z", "x"],
          ],
          [
            ["x", "y"],
            ["x", "y"],
          ],
          [
            ["y", "x"],
            ["x", "y"],
          ],
        ],
        [
          [
            ["z", "x", "y"],
            ["y", "z", "x"],
          ],
          [
            ["x", "y"],
            ["x", "y"],
          ],
          [
            ["y", "x"],
            ["y", "x"],
          ],
        ],
      ],
    ]);
  });

  it("refuses each without its capability, writing nothing: a saved search's move throws, a bookmark's is logged and resolves false", async () => {
    const logs: string[] = [];
    const saved: State[] = [];
    const profiles = createProfiles({
      initial: three,
      save: (state) => {
        saved.push(state);

        return Promise.resolve();
      },
      newId: () => "new",
      profileName: (n) => `Profile ${n}`,
      clearSession: () => Promise.resolve(),
      removePartitionFolder: () => Promise.resolve("missing"),
      now: () => 0,
      log: recordInto(logs),
      can: (capability) =>
        capability !== "savedSearches" && capability !== "bookmarks",
    });

    await expect(profiles.moveSavedSearch("b", "y", 0)).rejects.toThrow(
      "Saved searches need Meru Pro"
    );
    const moved = await profiles.moveBookmark("b", "y", 0);

    expect([moved, logs, saved]).toStrictEqual([
      false,
      ["profile-change-refused needs=bookmarks"],
      [],
    ]);
  });
});

describe("tabs, splits and bookmarks without Meru Pro", () => {
  const decoded = decodeState({
    version: 1,
    profiles: [
      {
        id: "a",
        name: "Default",
        tabs: [
          {
            id: "gmail",
            app: "gmail",
            url: "https://mail.google.com/",
            title: "",
            pinned: true,
          },
          {
            id: "c",
            app: "calendar",
            url: "https://calendar.google.com/",
            title: "",
            pinned: true,
            opensLinks: true,
          },
          {
            id: "d1",
            app: "drive",
            url: "https://drive.google.com/",
            title: "",
          },
          {
            id: "d2",
            app: "drive",
            url: "https://drive.google.com/2",
            title: "",
          },
        ],
        selectedTabId: "d1",
        splits: [
          {
            root: {
              direction: "row",
              children: [
                { size: 0.5, pane: "d1" },
                { size: 0.5, pane: "d2" },
              ],
            },
          },
        ],
        bookmarks: [
          {
            id: "b",
            url: "https://docs.google.com/x",
            title: "Doc",
            app: "docs",
          },
        ],
      },
    ],
    selectedProfileId: "a",
  });

  if (decoded.kind !== "read") {
    throw new Error("The fixture does not decode");
  }

  const stored = decoded.value;
  const refused = ["workspaceApps", "splitView", "bookmarks"] as const;
  const gmailKey = { profileId: "a", tabId: "gmail" };
  const calendar = APPS.find((app) => app.id === "calendar");
  const gmail = APPS.find((app) => app.id === "gmail");

  const page = {
    url: "https://docs.google.com/y",
    title: "Y",
    app: "docs",
  } as const;
  const calendarKey = { profileId: "a", tabId: "c" };

  /** Each change the gate refuses, which the same run with the grants makes. */
  const tryEach = (profiles: ReturnType<typeof setupGated>["profiles"]) => {
    if (!calendar || !gmail) {
      throw new Error("The registry lacks an app");
    }

    return Promise.all([
      profiles
        .openTab("a", calendar, calendar.home, "new")
        .then((opened) => opened !== undefined),
      profiles
        .openTab("a", gmail, gmail.home, "gmail", undefined, "row")
        .then((opened) => opened !== undefined),
      profiles.setPinned(gmailKey, false),
      profiles.setSleepWhenIdle(gmailKey, true),
      profiles.toggleBookmark("a", page).then((now) => now !== undefined),
      profiles.setOpensLinks({ profileId: "a", tabId: "d1" }, true),
    ]);
  };

  it("opens, unpins, marks Sleep When Idle, splits, bookmarks and marks a links tab nothing on the free version, and writes nothing, where a licensed run makes each change", async () => {
    const free = setupGated(stored, refused);
    const licensed = setupGated(stored, []);

    expect([
      await tryEach(free.profiles),
      free.saved,
      await tryEach(licensed.profiles),
    ]).toStrictEqual([
      [false, false, false, false, false, false],
      [],
      [true, true, true, true, true, true],
    ]);
  });

  const splitting = async (refusing: readonly Capability[]) => {
    const { profiles, saved } = setupGated(stored, refusing);

    return [
      profiles.get().profiles[0]?.tabs.length,
      await profiles.splitTab(calendarKey, "row"),
      await profiles.splitOntoTab(calendarKey, "gmail"),
      saved.length,
    ];
  };

  it("splits no tab without splitView, by the menu or a drop onto another, while every tab shows", async () => {
    expect([await splitting(["splitView"]), await splitting([])]).toStrictEqual(
      [
        [4, false, false, 0],
        [4, true, true, 2],
      ]
    );
  });

  it("still opens a link in the Gmail tab, writing every hidden tab, the split and the bookmark back as stored", async () => {
    const { profiles, saved } = setupGated(stored, refused);

    if (!gmail) {
      throw new Error("The registry lacks Gmail");
    }

    const opened = await profiles.openTab(
      "a",
      gmail,
      "https://mail.google.com/#starred",
      "gmail"
    );
    const [written] = saved;

    expect([
      opened?.tabId,
      profiles.get().profiles[0]?.tabs.length,
      written?.profiles[0]?.tabs.length,
      written?.profiles[0]?.selectedTabId,
      written?.profiles[0]?.splits,
      written?.profiles[0]?.bookmarks,
      written?.profiles[0]?.tabs[1],
    ]).toStrictEqual([
      "gmail",
      1,
      4,
      "d1",
      stored.profiles[0]?.splits,
      stored.profiles[0]?.bookmarks,
      stored.profiles[0]?.tabs[1],
    ]);
    expect(written?.profiles[0]?.tabs[1]).toMatchObject({ opensLinks: true });
  });

  it("brings the tabs, the split and the bookmark back at once with a license", () => {
    const { profiles, heard, license } = setupGated(stored, refused);

    license();

    expect([profiles.get().profiles[0], heard.length]).toStrictEqual([
      stored.profiles[0],
      1,
    ]);
  });
});

/** Profiles that may use the first profile alone until `license`. */
const setupFree = (initial: State = two) => {
  let multiple = false;
  const saved: State[] = [];
  const cleared: string[] = [];
  const heard: State[] = [];
  const profiles = createProfiles({
    initial,
    save: (state) => {
      saved.push(state);

      return Promise.resolve();
    },
    newId: () => "new",
    profileName: (n) => `Profile ${n}`,
    clearSession: (partition) => {
      cleared.push(partition);

      return Promise.resolve();
    },
    removePartitionFolder: (name) => {
      cleared.push(`folder ${name}`);

      return Promise.resolve("deleted");
    },
    now: () => 0,
    log: silentLog,
    can: (capability) => (capability === "profiles" ? multiple : true),
  });

  profiles.onChange((state) => heard.push(state));

  return {
    profiles,
    saved,
    cleared,
    heard,
    license: () => {
      multiple = true;
      profiles.recheck();
    },
  };
};

describe("one profile alone, on the free version", () => {
  it("shows the first profile alone, selected, whichever is stored selected, and lists the other as locked", () => {
    const { profiles } = setupFree();

    expect(profiles.get().profiles.map(({ id }) => id)).toStrictEqual(["a"]);
    expect(profiles.get().selectedProfileId).toBe("a");
    expect(profiles.locked().map(({ id }) => id)).toStrictEqual(["b"]);
  });

  it("writes every change with the other profile and the stored selection as found", async () => {
    const { profiles, saved } = setupFree();
    const calendar = APPS.find((app) => app.id === "calendar");

    if (!calendar) {
      throw new Error("No Calendar app");
    }

    const bounds = { x: 0, y: 0, width: 800, height: 600 };

    await profiles.rename("a", "Mine");
    await profiles.openTab("a", calendar, calendar.home, "tab");
    await profiles.setOwnWindowBounds({ profileId: "a", tabId: "tab" }, bounds);
    await profiles.setTabbedInbox("a", true);
    await profiles.switchDoNotDisturb(null);
    await profiles.change((state) => ({ ...state, downloads: [] }));

    const [first, second] = two.profiles;

    expect(
      saved.map(({ selectedProfileId }) => selectedProfileId)
    ).toStrictEqual(["b", "b", "b", "b", "b", "b"]);
    expect(saved.at(-1)).toStrictEqual({
      ...two,
      profiles: [
        {
          ...first,
          name: "Mine",
          tabs: [
            ...(first?.tabs ?? []),
            {
              id: "tab",
              app: "calendar",
              url: calendar.home,
              title: "",
              windowBounds: bounds,
            },
          ],
          selectedTabId: "tab",
          tabbedInbox: true,
        },
        second,
      ],
      selectedProfileId: "b",
      doNotDisturb: { until: null },
      downloads: [],
    });
    expect(profiles.get().profiles).toHaveLength(1);
  });

  it("adds no profile and writes nothing", async () => {
    const { profiles, saved } = setupFree();

    await expect(profiles.add()).resolves.toBeUndefined();
    expect(saved).toStrictEqual([]);
  });

  it("brings the other profile back, selected as stored, once a license allows it, writing nothing", () => {
    const { profiles, saved, heard, license } = setupFree();

    license();

    expect(heard.map((state) => state.selectedProfileId)).toStrictEqual(["b"]);
    expect(profiles.get().profiles.map(({ id }) => id)).toStrictEqual([
      "a",
      "b",
    ]);
    expect(profiles.locked()).toStrictEqual([]);
    expect(saved).toStrictEqual([]);
  });

  it("never clears a profile it does not use that the list to clear still names, and clears one removed", async () => {
    const { profiles, cleared, saved } = setupFree({
      ...two,
      profilesToClear: ["b", "c"],
    });

    await profiles.finishRemovals();

    expect(cleared).toStrictEqual(["folder c"]);
    expect(saved.at(-1)?.profilesToClear).toStrictEqual([]);
    expect(saved.at(-1)?.profiles.map(({ id }) => id)).toStrictEqual([
      "a",
      "b",
    ]);
  });
});

describe("opening a tab under Open Google apps in", () => {
  it("writes a background tab unselected and a window request in its own window under Tabs", async () => {
    const saved: State[] = [];
    const profiles = createProfiles({
      initial: two,
      save: (written) => {
        saved.push(written);

        return Promise.resolve();
      },
      newId: () => "unused",
      profileName: (n) => `Profile ${n}`,
      clearSession: () => Promise.resolve(),
      removePartitionFolder: () => Promise.resolve("missing"),
      now: () => 0,
      log: silentLog,
      openAppsIn: () => "tabs",
    });
    const calendar = APPS.find((app) => app.id === "calendar");

    if (!calendar) {
      throw new Error("The registry lacks Calendar");
    }

    const behind = await profiles.openTab(
      "b",
      calendar,
      calendar.home,
      "c1",
      undefined,
      undefined,
      "background"
    );
    const apart = await profiles.openTab(
      "b",
      calendar,
      calendar.home,
      "c2",
      undefined,
      undefined,
      "window"
    );
    const written = saved.at(-1)?.profiles[1];

    expect([
      behind?.ownWindow,
      apart?.ownWindow,
      written?.selectedTabId,
      written?.tabs.map((tab) => [
        (tab as Tab).id,
        (tab as Tab).ownWindow ?? false,
      ]),
    ]).toStrictEqual([
      undefined,
      true,
      "gmail",
      [
        ["gmail", false],
        ["c1", false],
        ["c2", true],
      ],
    ]);
  });

  it("reads the setting of the profile the tab opens in, at each open", async () => {
    const asked: string[] = [];
    let inWindows = new Set(["a"]);
    const profiles = createProfiles({
      initial: two,
      save: () => Promise.resolve(),
      newId: () => "unused",
      profileName: (n) => `Profile ${n}`,
      clearSession: () => Promise.resolve(),
      removePartitionFolder: () => Promise.resolve("missing"),
      now: () => 0,
      log: silentLog,
      openAppsIn: (profileId) => {
        asked.push(profileId);

        return inWindows.has(profileId) ? "windows" : "tabs";
      },
    });
    const calendar = APPS.find((app) => app.id === "calendar");

    if (!calendar) {
      throw new Error("The registry lacks Calendar");
    }

    const first = await profiles.openTab("a", calendar, calendar.home, "c1");
    const second = await profiles.openTab("b", calendar, calendar.home, "c2");

    inWindows = new Set();

    const third = await profiles.openTab("a", calendar, calendar.home, "c3");

    expect([
      asked,
      [first?.ownWindow, second?.ownWindow, third?.ownWindow],
      profiles.get().profiles.map((profile) => profile.selectedTabId),
    ]).toStrictEqual([
      ["a", "b", "a"],
      [true, undefined, undefined],
      ["c3", "c2"],
    ]);
  });

  it("opens Duplicate of a pinned app as a tab while Open Google apps in Meru is off for the profile, New window though it is", async () => {
    const calendar = APPS.find((app) => app.id === "calendar");

    if (!calendar) {
      throw new Error("The registry lacks Calendar");
    }

    const pinned = {
      id: "c",
      app: "calendar",
      url: calendar.home,
      title: "",
      pinned: true,
    };
    const settings = createSettingsStore({
      initial: {
        ...createInitialSettings(),
        openAppsIn: "windows",
        profiles: { a: { openAppsInMeru: false } },
      },
      save: () => Promise.resolve(),
      platform: "linux",
      log: silentLog,
    });
    const profiles = createProfiles({
      initial: {
        ...two,
        profiles: two.profiles.map((profile) => ({
          ...profile,
          tabs: [...profile.tabs, pinned],
        })),
      },
      save: () => Promise.resolve(),
      newId: () => "unused",
      profileName: (n) => `Profile ${n}`,
      clearSession: () => Promise.resolve(),
      removePartitionFolder: () => Promise.resolve("missing"),
      now: () => 0,
      log: silentLog,
      openAppsIn: openAppsInOf(settings),
    });
    const duplicate = (profileId: string) =>
      profiles.openTab(profileId, calendar, pinned.url, `${profileId}-copy`);

    const off = await duplicate("a");
    const on = await duplicate("b");

    expect([off?.ownWindow, on?.ownWindow]).toStrictEqual([undefined, true]);
  });
});
