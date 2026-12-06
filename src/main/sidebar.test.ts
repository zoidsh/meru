import { describe, expect, it } from "vitest";

import type { TitlebarAppsPlacement } from "#core/settings.ts";
import { gmailTab, newProfile } from "#core/state.ts";
import type { State, Tab } from "#core/state.ts";

import { createSidebar } from "./sidebar.ts";

const withTabs = (tabs: Tab[], selectedProfileId = "a"): State => ({
  version: 1,
  profiles: [{ ...newProfile("a", "Default"), tabs }, newProfile("b", "Work")],
  selectedProfileId,
});

const calendar = { id: "c1", app: "calendar", url: "", title: "" };

const setup = (
  initial: State,
  showsWindows = true,
  {
    placed = "auto",
    pro = true,
  }: { placed?: TitlebarAppsPlacement; pro?: boolean } = {}
) => {
  let state = initial;
  let shows = showsWindows;
  let placement = placed;
  let canUseApps = pro;
  const listeners: ((next: State) => void)[] = [];
  const settingListeners: (() => void)[] = [];
  const placementListeners: (() => void)[] = [];
  const licenseListeners: (() => void)[] = [];
  const sidebar = createSidebar({
    profiles: {
      get: () => state,
      onChange: (listener) => {
        listeners.push(listener);
      },
    },
    showWindows: {
      get: () => shows,
      onChange: (listener) => {
        settingListeners.push(listener);
      },
    },
    placement: {
      get: () => placement,
      onChange: (listener) => {
        placementListeners.push(listener);
      },
    },
    entitlement: {
      can: (capability) => capability === "workspaceApps" && canUseApps,
      onChange: (listener) => {
        licenseListeners.push(listener);
      },
    },
  });
  let heard = 0;

  sidebar.onChange(() => {
    heard += 1;
  });

  return {
    sidebar,
    heard: () => heard,
    set: (next: State) => {
      state = next;

      for (const listener of listeners) {
        listener(next);
      }
    },
    showWindows: (on: boolean) => {
      shows = on;

      for (const listener of settingListeners) {
        listener();
      }
    },
    place: (next: TitlebarAppsPlacement) => {
      placement = next;

      for (const listener of placementListeners) {
        listener();
      }
    },
    license: (on: boolean) => {
      canUseApps = on;

      for (const listener of licenseListeners) {
        listener();
      }
    },
  };
};

describe(createSidebar, () => {
  it("follows the selected profile's tabs, and tells only of a change", () => {
    const window = setup(withTabs([gmailTab()]));

    expect(window.sidebar.current()).toBe("hidden");

    window.set(withTabs([gmailTab(), calendar]));

    expect([window.sidebar.current(), window.heard()]).toStrictEqual([
      "narrow",
      1,
    ]);

    window.set(withTabs([calendar, gmailTab()]));

    expect(window.heard()).toBe(1);
  });

  it("keeps a choice made by hand until a tab opens or closes", () => {
    const window = setup(withTabs([gmailTab(), calendar]));

    window.sidebar.toggleWidth();
    expect(window.sidebar.current()).toBe("wide");

    window.sidebar.toggleShown();
    expect(window.sidebar.current()).toBe("hidden");

    window.sidebar.toggleShown();
    expect(window.sidebar.current()).toBe("wide");

    window.set(withTabs([{ ...calendar, title: "Week" }, gmailTab()]));
    expect(window.sidebar.current()).toBe("wide");

    window.set(withTabs([gmailTab()]));
    expect([window.sidebar.current(), window.heard()]).toStrictEqual([
      "hidden",
      4,
    ]);
  });

  it("drops a choice made by hand when another profile is selected", () => {
    const window = setup(withTabs([gmailTab()]));

    window.sidebar.toggleShown();
    expect(window.sidebar.current()).toBe("narrow");

    window.set(withTabs([gmailTab()], "b"));
    window.set(withTabs([gmailTab()], "a"));

    expect(window.sidebar.current()).toBe("hidden");
  });

  it("counts only the tabs it lists, following Show windows in the sidebar as it changes and keeping a choice made by hand", () => {
    const own = { ...calendar, ownWindow: true as const };
    const window = setup(withTabs([gmailTab(), own]), false);

    expect(window.sidebar.current()).toBe("hidden");

    window.showWindows(true);
    expect([window.sidebar.current(), window.heard()]).toStrictEqual([
      "narrow",
      1,
    ]);

    window.sidebar.toggleWidth();
    window.showWindows(false);
    window.showWindows(true);
    expect([window.sidebar.current(), window.heard()]).toStrictEqual([
      "wide",
      4,
    ]);
  });

  it("holds one tab open narrow under Placement Sidebar, following Placement and the license as they change", () => {
    const window = setup(withTabs([gmailTab()]), true, { pro: false });

    window.place("sidebar");
    expect([window.sidebar.current(), window.heard()]).toStrictEqual([
      "hidden",
      0,
    ]);

    window.license(true);
    expect([window.sidebar.current(), window.heard()]).toStrictEqual([
      "narrow",
      1,
    ]);

    window.place("titlebar");
    expect([window.sidebar.current(), window.heard()]).toStrictEqual([
      "hidden",
      2,
    ]);

    window.place("sidebar");
    window.license(false);
    expect([window.sidebar.current(), window.heard()]).toStrictEqual([
      "hidden",
      4,
    ]);
  });

  it("lets the title bar's toggle hide a held sidebar until a tab opens or closes, and keeps that choice as Placement changes", () => {
    const window = setup(withTabs([gmailTab()]), true, { placed: "sidebar" });

    window.sidebar.toggleShown();
    expect(window.sidebar.current()).toBe("hidden");

    window.place("auto");
    window.place("sidebar");
    expect(window.sidebar.current()).toBe("hidden");

    window.set(withTabs([gmailTab(), calendar]));
    window.set(withTabs([gmailTab()]));
    expect(window.sidebar.current()).toBe("narrow");
  });
});
