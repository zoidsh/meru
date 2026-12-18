import { describe, expect, it } from "vitest";

import { APPS, findApp } from "#core/apps.ts";
import type { AppOpening } from "#core/apps.ts";
import type { Capability } from "#core/entitlement.ts";
import { silentLog } from "#core/log.fake.ts";
import { gmailTab, isTab, newProfile } from "#core/state.ts";
import type { State, Tab } from "#core/state.ts";
import type { TabStatus } from "#core/tab-machine.ts";
import { tabKey } from "#core/tabs.ts";
import type { TabKey } from "#core/tabs.ts";

import { createClosedTabs } from "./closed-tabs.ts";
import { createProfiles } from "./profiles.ts";

const CALENDAR = "https://calendar.google.com/calendar/r";
const DRIVE = "https://drive.google.com/drive/my-drive";

const tab = (
  id: string,
  app: string,
  url: string,
  more: Partial<Tab> = {}
): Tab => ({
  id,
  app,
  url,
  title: id,
  ...more,
});

/** Gmail, pinned, Calendar and Drive in profile `a`, Calendar selected; an empty profile `b`. */
const initial = (): State => ({
  version: 1,
  profiles: [
    {
      ...newProfile("a", "Default"),
      tabs: [
        gmailTab(),
        tab("c", "calendar", CALENDAR),
        tab("d", "drive", DRIVE),
      ],
      selectedTabId: "c",
    },
    {
      ...newProfile("b", "Profile 2"),
      tabs: [gmailTab()],
      selectedTabId: "gmail",
    },
  ],
  selectedProfileId: "a",
});

/**
 * Closed tabs over the profiles service, whose writes are kept, and a
 * hand-written stand-in for the tab views: each tab's page and status as a
 * test sets them, an open that commits the change as the views do, and
 * every step in order.
 */
const setup = ({ start = initial() }: { start?: State } = {}) => {
  const steps: string[] = [];
  const saved: State[] = [];
  const pages = new Map<string, { url: string; status: TabStatus }>();
  const pending = new Map<string, string>();
  const granted = new Set<Capability>(["workspaceApps", "splitView"]);
  let multipleProfiles = true;
  let opening: AppOpening = { openAppsInMeru: true, appsInDefaultBrowser: [] };
  let ids = 0;

  const profiles = createProfiles({
    initial: start,
    save: (state) => {
      saved.push(state);

      return Promise.resolve();
    },
    newId: () => "unused",
    profileName: (n) => `Profile ${n}`,
    clearSession: () => Promise.resolve(),
    removePartitionFolder: () => Promise.resolve("missing"),
    now: () => 0,
    log: silentLog,
    can: (capability) =>
      capability === "profiles" ? multipleProfiles : granted.has(capability),
    openAppsIn: () => "windows",
  });

  // As the views do once a change is told: a closed tab's page is gone.
  profiles.onChange((state) => {
    const shown = new Set(
      state.profiles.flatMap((profile) =>
        profile.tabs
          .filter(isTab)
          .map((each) => tabKey({ profileId: profile.id, tabId: each.id }))
      )
    );

    for (const key of pages.keys()) {
      if (!shown.has(key)) {
        pages.delete(key);
      }
    }
  });

  const closedTabs = createClosedTabs({
    profiles,
    views: {
      page: (key) => {
        const page = pages.get(tabKey(key));

        return page && { url: page.url, title: undefined };
      },
      status: (key) => pages.get(tabKey(key))?.status ?? { kind: "unloaded" },
      pendingUrl: (key) => pending.get(tabKey(key)),
      open: async (profileId, app, url) => {
        steps.push(`open ${app.id} ${url}`);
        await profiles.openTab(profileId, app, url, "unused");
      },
      reopen: async (key, url, commit) => {
        steps.push(`load ${tabKey(key)} ${url}`);
        await commit();
      },
    },
    apps: APPS,
    canUseApps: () => granted.has("workspaceApps"),
    appOpening: () => opening,
    newId: () => {
      ids += 1;

      return `new-${ids}`;
    },
    closeCovering: () => {
      steps.push("close covering");
    },
    revealMain: () => {
      steps.push("reveal main");
    },
    revealGmail: (profileId) => {
      steps.push(`reveal gmail ${profileId}`);
    },
    log: silentLog,
  });

  const profileOf = (profileId = "a") => {
    const profile = profiles.get().profiles.find(({ id }) => id === profileId);

    if (!profile) {
      throw new Error(`No profile ${profileId}`);
    }

    return profile;
  };

  return {
    profiles,
    closedTabs,
    steps,
    saved,
    /** Gives the tab a page at `url`, in `status`. */
    showPage: (key: TabKey, url: string, status?: TabStatus) => {
      pages.set(tabKey(key), { url, status: status ?? { kind: "live" } });
    },
    sendTo: (key: TabKey, url: string) => {
      pending.set(tabKey(key), url);
    },
    grant: (capability: Capability, on: boolean) => {
      if (on) {
        granted.add(capability);
      } else {
        granted.delete(capability);
      }

      multipleProfiles = granted.has("workspaceApps");
      profiles.recheck();
    },
    setOpening: (next: AppOpening) => {
      opening = next;
    },
    profileOf,
    /** The profile's tabs, by id, in stored order, and the selected one. */
    tabsOf: (profileId = "a") => {
      const profile = profileOf(profileId);

      return [
        profile.tabs.filter(isTab).map((each) => each.id),
        profile.selectedTabId,
      ];
    },
  };
};

const app = (id: string) => {
  const found = findApp(APPS, id);

  if (!found) {
    throw new Error(`No app ${id}`);
  }

  return found;
};

const key = (tabId: string, profileId = "a"): TabKey => ({ profileId, tabId });

describe("recording a closed tab", () => {
  it("keeps where its page is: what it shows, else where its next load goes, else the saved URL, and the saved URL for an error or crashed page", async () => {
    const { profiles, closedTabs, showPage, sendTo, steps } = setup({
      start: {
        ...initial(),
        profiles: [
          {
            ...newProfile("a", "Default"),
            tabs: [
              gmailTab(),
              tab("c", "calendar", CALENDAR),
              tab("d", "drive", DRIVE),
              tab("s", "sheets", "https://docs.google.com/spreadsheets/d/s"),
              tab("o", "docs", "https://docs.google.com/document/d/o"),
            ],
            selectedTabId: "gmail",
          },
        ],
      },
    });

    showPage(key("c"), `${CALENDAR}/week`);
    sendTo(key("d"), `${DRIVE}/x`);
    showPage(key("s"), "chrome-error://chromewebdata/", {
      kind: "failed",
      reason: { name: "ERR_FAILED", code: -2 },
      attempt: 1,
      retrying: false,
    } as TabStatus);
    showPage(key("o"), "https://docs.google.com/document/d/o/crashed", {
      kind: "crashed",
      reason: "crashed",
    } as TabStatus);

    // One after another, as a person closes them and presses the key.
    await profiles.closeTab(key("c"));
    await profiles.closeTab(key("d"));
    await profiles.closeTab(key("s"));
    await profiles.closeTab(key("o"));
    await closedTabs.reopen("a");
    await closedTabs.reopen("a");
    await closedTabs.reopen("a");
    await closedTabs.reopen("a");

    expect(steps.filter((step) => step.startsWith("load"))).toStrictEqual([
      "load a/new-1 https://docs.google.com/document/d/o",
      "load a/new-2 https://docs.google.com/spreadsheets/d/s",
      `load a/new-3 ${DRIVE}/x`,
      `load a/new-4 ${CALENDAR}/week`,
    ]);
  });

  it("records Close Tab, a close of a tab's own window, and Close Other Tabs, but not a page that only downloaded", async () => {
    const { profiles, closedTabs, tabsOf } = setup();

    await profiles.moveToOwnWindow(key("d"));
    // Its own window's close is Close Tab.
    await profiles.closeTab(key("d"));
    await profiles.closeTab(key("c"), { record: false });

    expect([tabsOf(), closedTabs.canReopen("a")]).toStrictEqual([
      [["gmail"], "gmail"],
      true,
    ]);

    await closedTabs.reopen("a");

    expect([
      tabsOf(),
      tabsOf()[1] === "new-1" &&
        Object.hasOwn(setupTab(profiles, "new-1"), "ownWindow"),
      closedTabs.canReopen("a"),
    ]).toStrictEqual([[["gmail", "new-1"], "new-1"], false, false]);

    await profiles.closeOtherTabs(key("gmail"), true);

    expect([tabsOf()[0], closedTabs.canReopen("a")]).toStrictEqual([
      ["gmail"],
      true,
    ]);
  });

  it("tells of a close through the profiles' change alone, which finds the entry recorded, and of a reopen itself", async () => {
    const { profiles, closedTabs } = setup();
    const heard: string[] = [];

    profiles.onChange(() => {
      heard.push(`profiles ${closedTabs.canReopen("a")}`);
    });
    closedTabs.onChange(() => {
      heard.push("closed tabs");
    });

    await profiles.closeTab(key("d"));

    expect(heard).toStrictEqual(["profiles true"]);

    heard.length = 0;
    await closedTabs.reopen("a");

    expect(heard).toContain("closed tabs");
  });

  it("records nothing as a tab sleeps, a profile sleeps or is turned off, or a tab moves between windows, and keeps the list through them", async () => {
    const { profiles, closedTabs } = setup();

    await profiles.moveToOwnWindow(key("d"));
    await profiles.moveToMainWindow(key("d"), true);
    await profiles.sleep("b");

    expect(closedTabs.canReopen("a")).toBeFalsy();

    await profiles.closeTab(key("c"));
    await profiles.select("b");
    await profiles.sleep("a");
    await profiles.setEnabled("a", false);
    await profiles.setEnabled("a", true);

    expect(closedTabs.canReopen("a")).toBeTruthy();
  });

  it("forgets a list as Meru quits: a run that starts again has nothing to reopen, and the closed tabs were never written", async () => {
    const first = setup();

    await first.profiles.closeTab(key("c"));

    const second = setup({ start: first.profiles.get() });

    expect([
      first.closedTabs.canReopen("a"),
      second.closedTabs.canReopen("a"),
      first.saved.map((state) => Object.keys(state).toSorted()),
    ]).toStrictEqual([
      true,
      false,
      [["profiles", "selectedProfileId", "version"]],
    ]);
  });

  it("drops a removed profile's list, and one Delete Browsing Data asks to forget, but keeps one the run only locks", async () => {
    const { profiles, closedTabs, grant } = setup();

    await profiles.closeTab(key("c"));
    await profiles.select("b");
    await profiles.openTab("b", app("calendar"), CALENDAR, "bc");
    await profiles.closeTab(key("bc", "b"));

    grant("workspaceApps", false);
    grant("workspaceApps", true);

    expect([
      closedTabs.canReopen("a"),
      closedTabs.canReopen("b"),
    ]).toStrictEqual([true, true]);

    closedTabs.forget("b");
    await profiles.remove("a");

    expect([
      closedTabs.canReopen("a"),
      closedTabs.canReopen("b"),
    ]).toStrictEqual([false, false]);
  });
});

/** The stored tab `tabId` of profile `a`. */
const setupTab = (
  profiles: ReturnType<typeof setup>["profiles"],
  tabId: string
) => {
  const found = profiles
    .get()
    .profiles[0]?.tabs.filter(isTab)
    .find((each) => each.id === tabId);

  if (!found) {
    throw new Error(`No tab ${tabId}`);
  }

  return found;
};

describe("reopening a closed tab", () => {
  it("puts it back at its place, selected, in the main window whatever Open Google apps in says, after closing what covers the page, and writes it", async () => {
    const { profiles, closedTabs, steps, saved, tabsOf } = setup();

    await profiles.closeTab(key("c"));
    await closedTabs.reopen("a");

    expect([
      tabsOf(),
      steps,
      saved
        .at(-1)
        ?.profiles[0]?.tabs.filter(isTab)
        .map((each) => [each.id, each.app, each.url, each.ownWindow ?? null]),
    ]).toStrictEqual([
      [["gmail", "new-1", "d"], "new-1"],
      ["close covering", `load a/new-1 ${CALENDAR}`, "reveal main"],
      [
        ["gmail", "gmail", gmailTab().url, null],
        ["new-1", "calendar", CALENDAR, null],
        ["d", "drive", DRIVE, null],
      ],
    ]);
  });

  it("acts on the profile asked for alone", async () => {
    const { profiles, closedTabs, tabsOf } = setup();

    await profiles.closeTab(key("c"));
    await closedTabs.reopen("b");

    expect([tabsOf("b"), closedTabs.canReopen("a")]).toStrictEqual([
      [["gmail"], "gmail"],
      true,
    ]);
  });

  it("drops the newest entries whose app cannot open in Meru now, without sending them anywhere", async () => {
    const { profiles, closedTabs, setOpening, steps, tabsOf } = setup();

    await profiles.closeTab(key("c"));
    await profiles.closeTab(key("d"));
    setOpening({ openAppsInMeru: true, appsInDefaultBrowser: ["drive"] });
    await closedTabs.reopen("a");

    setOpening({ openAppsInMeru: true, appsInDefaultBrowser: [] });

    expect([
      tabsOf()[0],
      closedTabs.canReopen("a"),
      steps.filter((step) => step.startsWith("open")),
    ]).toStrictEqual([["gmail", "new-1"], false, []]);

    await profiles.closeTab(key("new-1"));
    setOpening({ openAppsInMeru: false, appsInDefaultBrowser: [] });

    expect(closedTabs.canReopen("a")).toBeFalsy();
  });

  it("keeps the entries while the license is lost, refusing them, and reopens them once it is back", async () => {
    const { profiles, closedTabs, grant, steps, tabsOf } = setup();

    await profiles.closeTab(key("c"));
    await profiles.closeTab(key("d"));
    grant("workspaceApps", false);

    // As the menu reads its context, and a press finds nothing.
    const refused = closedTabs.canReopen("a");

    await closedTabs.reopen("a");
    grant("workspaceApps", true);
    await closedTabs.reopen("a");
    await closedTabs.reopen("a");

    expect([
      refused,
      steps.filter((step) => step.startsWith("load")),
      tabsOf()[0],
    ]).toStrictEqual([
      false,
      [`load a/new-1 ${DRIVE}`, `load a/new-2 ${CALENDAR}`],
      ["gmail", "new-2", "new-1"],
    ]);
  });

  it("sends the profile's Gmail tab to a closed Gmail tab's page rather than opening another, using the entry up", async () => {
    const { profiles, closedTabs, showPage, steps, tabsOf } = setup();

    await profiles.setPinned(key("gmail"), false);
    showPage(key("gmail"), "https://mail.google.com/mail/u/0/#sent");
    await profiles.closeTab(key("gmail"));
    await profiles.openTab(
      "a",
      app("gmail"),
      "https://mail.google.com/mail/u/0/",
      "gmail"
    );
    await closedTabs.reopen("a");

    expect([tabsOf(), steps, closedTabs.canReopen("a")]).toStrictEqual([
      [["c", "d", "gmail"], "gmail"],
      [
        "close covering",
        "open gmail https://mail.google.com/mail/u/0/#sent",
        "reveal gmail a",
      ],
      false,
    ]);
  });
});
