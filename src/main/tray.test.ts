import { delay } from "es-toolkit";
import { describe, expect, it } from "vitest";

import { silentLog } from "#core/log.fake.ts";
import type { Platform } from "#core/platform.ts";
import { createInitialSettings, readSetting } from "#core/settings.ts";
import type { SettingKey, SettingValue } from "#core/settings.ts";
import { gmailTab, newProfile } from "#core/state.ts";
import type { DoNotDisturb, State } from "#core/state.ts";
import type { TrayFactory, TrayMenuItem } from "#platform/tray.ts";

import { createApplicationMenu } from "./application-menu.ts";
import { contextOf } from "./command-context.fake.ts";
import { COMMANDS } from "./commands.ts";
import type { CommandActions } from "./commands.ts";
import { createTray } from "./tray.ts";

/** One fake icon at a time, as the app has. */
const createFakeTrays = () => {
  const events: string[] = [];
  let current:
    | {
        image: string;
        title: string;
        toolTip: string;
        contextMenu: readonly TrayMenuItem[] | undefined;
        popped: readonly TrayMenuItem[] | undefined;
        click?: () => void;
        rightClick?: () => void;
      }
    | undefined;

  const trays: TrayFactory = {
    create: (image) => {
      const icon = {
        image,
        title: "",
        toolTip: "",
        contextMenu: undefined as readonly TrayMenuItem[] | undefined,
        popped: undefined as readonly TrayMenuItem[] | undefined,
      } as NonNullable<typeof current>;

      current = icon;
      events.push("create");

      return {
        setImage: (name) => {
          icon.image = name;
        },
        setTitle: (title) => {
          icon.title = title;
        },
        setToolTip: (text) => {
          icon.toolTip = text;
        },
        setContextMenu: (items) => {
          events.push("setContextMenu");
          icon.contextMenu = items;
        },
        popUpMenu: (items) => {
          icon.popped = items;
        },
        onClick: (listener) => {
          icon.click = listener;
        },
        onRightClick: (listener) => {
          icon.rightClick = listener;
        },
        destroy: () => {
          events.push("destroy");
          current = undefined;
        },
      };
    },
  };

  return { trays, events, icon: () => current };
};

const labels = (items: readonly TrayMenuItem[] | undefined) =>
  items?.map((item) => (item.kind === "separator" ? "-" : item.label));

const clickLabel = (
  items: readonly TrayMenuItem[] | undefined,
  label: string
) => {
  const item = items?.find(
    (candidate) => candidate.kind !== "separator" && candidate.label === label
  );

  if (item === undefined || item.kind === "separator") {
    throw new Error(`No item ${label}`);
  }

  item.click();
};

/** The menu's Do Not Disturb item, its click aside. */
const doNotDisturbItem = (items: readonly TrayMenuItem[] | undefined) => {
  const item = items?.find((candidate) => candidate.kind === "checkbox");

  if (item?.kind !== "checkbox") {
    return item;
  }

  const { click: _click, ...shown } = item;

  return shown;
};

const stateOf = (...names: string[]): State => {
  const profiles = names.map((name, index) => ({
    ...newProfile(`p${index}`, name),
    tabs: [{ ...gmailTab(), id: "mail" }],
    selectedTabId: "mail",
  }));

  return {
    version: 1,
    profiles,
    selectedProfileId: profiles[0]?.id ?? "",
  };
};

const setup = ({
  platform = "darwin" as Platform,
  names = ["Home", "Work"],
  disabled = [] as string[],
  settings = {} as Record<string, unknown>,
  pro = true,
  doNotDisturb = undefined as DoNotDisturb | undefined,
  switchFails = false,
} = {}) => {
  const fake = createFakeTrays();
  const counts = new Map<string, number | null>();
  const calls: string[] = [];
  const values = { ...createInitialSettings(), tray: true, ...settings };
  let visible = true;
  let minimized = false;
  let active = true;
  let dark = false;
  let locale = "en";
  let holding = doNotDisturb;

  // The application menu itself, so the tray's item is the registry's own
  // command, run as the menu runs it.
  const menu = createApplicationMenu({
    platform,
    appName: "Meru",
    commands: () => COMMANDS,
    context: () => ({
      ...contextOf(),
      doNotDisturb: holding,
      can: () => pro,
    }),
    actions: {
      switchDoNotDisturb: (choice) => {
        calls.push(
          choice === "off" ? "doNotDisturb off" : `doNotDisturb ${choice.id}`
        );

        if (switchFails) {
          return Promise.reject(new Error("The state could not be saved"));
        }

        holding = choice === "off" ? undefined : { until: null };

        return Promise.resolve();
      },
    } as Partial<CommandActions> as CommandActions,
    locale: () => locale,
    zoom: () => false,
    setMenu: () => false,
    log: silentLog,
  });

  const tray = createTray({
    trays: fake.trays,
    platform,
    productName: "Meru",
    setting: <Key extends SettingKey>(key: Key): SettingValue<Key> =>
      readSetting(values, key, platform),
    isDark: () => dark,
    locale: () => locale,
    state: () => {
      const state = stateOf(...names);

      return {
        ...state,
        profiles: state.profiles.map((profile) =>
          disabled.includes(profile.id)
            ? { ...profile, disabled: true }
            : profile
        ),
      };
    },
    unread: (profileId) => counts.get(profileId) ?? null,
    window: {
      isVisible: () => visible,
      isMinimized: () => minimized,
      hide: () => {
        calls.push("hide");
        visible = false;
      },
    },
    activity: { isActive: () => active },
    reveal: (profileId) => {
      calls.push(profileId === undefined ? "reveal" : `reveal ${profileId}`);
      visible = true;
      minimized = false;
    },
    jumpTo: (profileId) => {
      calls.push(`jump ${profileId}`);

      return Promise.resolve();
    },
    doNotDisturb: () => menu.offered("doNotDisturb.toggle"),
    toggleDoNotDisturb: () => {
      menu.runCommand("doNotDisturb.toggle");
    },
    quit: () => {
      calls.push("quit");
    },
    log: silentLog,
  });

  return {
    ...fake,
    tray,
    calls,
    count: (profileId: string, count: number | null) => {
      counts.set(profileId, count);
      tray.update();
    },
    set: (key: string, value: unknown) => {
      Reflect.set(values, key, value);
      tray.update();
    },
    setVisible: (next: boolean) => {
      visible = next;
      tray.update();
    },
    /** Another app coming in front, or Meru coming back; nothing is told. */
    setActive: (next: boolean) => {
      active = next;
    },
    /** As Electron on macOS hides a window another covers: no event. */
    hideUntold: () => {
      visible = false;
    },
    minimize: () => {
      minimized = true;
      tray.update();
    },
    setDark: (next: boolean) => {
      dark = next;
      tray.update();
    },
    setLocale: (next: string) => {
      locale = next;
      tray.update();
    },
    /** As the state's change tells the tray, whatever switched it. */
    setDoNotDisturb: (next: DoNotDisturb | undefined) => {
      holding = next;
      tray.update();
    },
    /** The menu as a right click opens it on macOS. */
    open: () => {
      tray.update();
      fake.icon()?.rightClick?.();

      return fake.icon()?.popped;
    },
  };
};

/** Lets a jump, which awaits the profile's selection, finish. */
const settle = () => delay(0);

describe(createTray, () => {
  it("shows no icon while the setting is off, and comes and goes with it", () => {
    const app = setup({ settings: { tray: false } });

    app.tray.update();

    expect(app.icon()).toBeUndefined();
    expect(app.tray.isShown()).toBeFalsy();

    app.set("tray", true);

    expect(app.icon()?.toolTip).toBe("Meru");
    expect(app.tray.isShown()).toBeTruthy();

    app.set("tray", false);

    expect(app.events).toStrictEqual(["create", "destroy"]);
  });

  it("puts the total beside the macOS menu bar icon, in full, and clears it at zero", () => {
    const app = setup();

    app.tray.update();
    app.count("p0", 120);
    app.count("p1", 3);

    expect(app.icon()?.image).toBe("IconMenuBarTemplate.png");
    expect(app.icon()?.title).toBe("123");

    app.count("p0", 0);
    app.count("p1", null);

    expect(app.icon()?.title).toBe("");
  });

  it("leaves the title out when the count beside the icon is turned off", () => {
    const app = setup({ settings: { trayUnreadCount: false } });

    app.count("p0", 4);

    expect(app.icon()?.title).toBe("");
  });

  it("swaps the image for unread mail on Windows and follows the theme", () => {
    const app = setup({ platform: "win32" });

    app.tray.update();

    expect(app.icon()?.image).toBe("IconTray-Dark.ico");

    app.count("p1", 2);

    expect(app.icon()?.image).toBe("IconTrayUnread-Dark.ico");

    app.setDark(true);

    expect(app.icon()?.image).toBe("IconTrayUnread-Light.ico");

    app.set("trayIconColor", "dark");

    expect(app.icon()?.image).toBe("IconTrayUnread-Dark.ico");
  });

  it("pops up a menu built as it opens on a right click on macOS and Windows", () => {
    for (const platform of ["darwin", "win32"] as const) {
      const app = setup({ platform });

      app.tray.update();

      expect(app.icon()?.contextMenu).toBeUndefined();

      app.count("p1", 150);
      app.icon()?.rightClick?.();

      expect(labels(app.icon()?.popped)).toStrictEqual([
        "Home",
        "Work (99+)",
        "-",
        "Do Not Disturb",
        "-",
        "Hide Meru",
        "-",
        platform === "darwin" ? "Quit Meru" : "Exit",
      ]);
    }
  });

  it("sets the menu on the icon on Linux, again only when it changes", () => {
    const app = setup({ platform: "linux", names: ["Home"] });

    app.tray.update();

    expect(labels(app.icon()?.contextMenu)).toStrictEqual([
      "Home",
      "-",
      "Do Not Disturb",
      "-",
      "Hide Meru",
      "-",
      "Quit",
    ]);

    app.tray.update();
    app.setVisible(false);

    expect(labels(app.icon()?.contextMenu)).toStrictEqual([
      "Home",
      "-",
      "Do Not Disturb",
      "-",
      "Show Meru",
      "-",
      "Quit",
    ]);
    expect(
      app.events.filter((event) => event === "setContextMenu")
    ).toHaveLength(2);
  });

  it("sets the menu on the icon on Linux again when the language changes, its entries the same", () => {
    const app = setup({ platform: "linux", names: ["Home"] });

    app.tray.update();
    app.setLocale("de");

    expect(
      app.events.filter((event) => event === "setContextMenu")
    ).toHaveLength(2);
  });

  it("shows a profile's name as text on Windows and Linux", () => {
    const app = setup({ platform: "linux", names: ["R&D"] });

    app.count("p0", 2);

    expect(labels(app.icon()?.contextMenu)?.[0]).toBe("R&&D (2)");
  });

  it("leaves a profile turned off out of its menu", () => {
    const app = setup({
      platform: "linux",
      names: ["Home", "Work", "Club"],
      disabled: ["p1"],
    });

    app.tray.update();

    expect(
      labels(app.icon()?.contextMenu)?.filter((label) =>
        ["Home", "Work", "Club"].includes(label)
      )
    ).toStrictEqual(["Home", "Club"]);
  });

  it("jumps to a profile from its item and reveals the window", async () => {
    const app = setup({ platform: "linux" });

    app.setVisible(false);
    clickLabel(app.icon()?.contextMenu, "Work");
    await settle();

    expect(app.calls).toStrictEqual(["jump p1", "reveal p1"]);
  });

  it("hides a shown window and reveals a hidden one from its toggle and its click", () => {
    const app = setup();

    app.tray.update();
    app.icon()?.click?.();

    expect(app.calls).toStrictEqual(["hide"]);

    app.icon()?.rightClick?.();
    clickLabel(app.icon()?.popped, "Show Meru");

    expect(app.calls).toStrictEqual(["hide", "reveal"]);
  });

  it("offers Show for a window hidden while covered on macOS, which Electron tells nothing of", () => {
    const app = setup();

    app.tray.update();
    app.hideUntold();
    app.icon()?.rightClick?.();

    expect(labels(app.icon()?.popped)).toContain("Show Meru");

    app.icon()?.click?.();

    expect(app.calls).toStrictEqual(["reveal"]);
  });

  it("offers Show for an open window while another app is in front on macOS, and Hide once Meru is in front", () => {
    const app = setup();

    app.tray.update();
    app.setActive(false);

    expect(labels(app.open())).toContain("Show Meru");

    app.icon()?.click?.();
    clickLabel(app.icon()?.popped, "Show Meru");

    expect(app.calls).toStrictEqual(["reveal", "reveal"]);

    app.setActive(true);

    expect(labels(app.open())).toContain("Hide Meru");

    app.icon()?.click?.();

    expect(app.calls).toStrictEqual(["reveal", "reveal", "hide"]);
  });

  it("hides an open window on Windows and Linux whatever app is in front", () => {
    const windows = setup({ platform: "win32" });

    windows.tray.update();
    windows.setActive(false);

    expect(labels(windows.open())).toContain("Hide Meru");

    windows.icon()?.click?.();

    expect(windows.calls).toStrictEqual(["hide"]);

    const linux = setup({ platform: "linux" });

    linux.setActive(false);
    linux.tray.update();

    expect(labels(linux.icon()?.contextMenu)).toContain("Hide Meru");
  });

  it("reveals the window as it was on a click, or first jumps to unread mail when asked to", async () => {
    const plain = setup();

    plain.setVisible(false);
    plain.count("p1", 1);
    plain.icon()?.click?.();
    await settle();

    expect(plain.calls).toStrictEqual(["reveal"]);

    const jumping = setup({ settings: { trayJumpsToUnread: true } });

    jumping.setVisible(false);
    jumping.count("p1", 1);
    jumping.icon()?.click?.();
    await settle();

    expect(jumping.calls).toStrictEqual(["jump p1", "reveal p1"]);
  });

  it("brings a minimized window back rather than hiding it, from its click and its menu", () => {
    const app = setup({ platform: "linux", names: ["Home"] });

    app.minimize();

    expect(labels(app.icon()?.contextMenu)).toContain("Show Meru");

    app.icon()?.click?.();

    expect(app.calls).toStrictEqual(["reveal"]);
  });

  it("does nothing more once closed for the quit, whatever changes after", () => {
    const app = setup();

    app.count("p0", 2);
    app.tray.close();
    app.count("p0", 3);
    app.set("trayIconColor", "light");

    expect(app.events).toStrictEqual(["create", "destroy"]);
    expect(app.tray.isShown()).toBeFalsy();
  });

  it("quits from its last item", () => {
    const app = setup({ platform: "win32" });

    app.tray.update();
    app.icon()?.rightClick?.();
    clickLabel(app.icon()?.popped, "Exit");

    expect(app.calls).toStrictEqual(["quit"]);
  });

  describe("Do Not Disturb", () => {
    const IN_AN_HOUR = Date.now() + 60 * 60 * 1000;

    it("offers it unchecked while off, set apart after the profiles, with no key", () => {
      const menu = setup().open();

      expect(labels(menu)).toStrictEqual([
        "Home",
        "Work",
        "-",
        "Do Not Disturb",
        "-",
        "Hide Meru",
        "-",
        "Quit Meru",
      ]);
      expect(doNotDisturbItem(menu)).toStrictEqual({
        kind: "checkbox",
        label: "Do Not Disturb",
        checked: false,
        enabled: true,
      });
    });

    it("checks it while it holds, until turned off or for a duration", () => {
      for (const doNotDisturb of [{ until: null }, { until: IN_AN_HOUR }]) {
        expect(doNotDisturbItem(setup({ doNotDisturb }).open())).toStrictEqual({
          kind: "checkbox",
          label: "Do Not Disturb",
          checked: true,
          enabled: true,
        });
      }
    });

    it("turns it on until turned off when off", async () => {
      const app = setup();

      clickLabel(app.open(), "Do Not Disturb");
      await settle();

      expect(app.calls).toStrictEqual(["doNotDisturb untilOff"]);
      expect(doNotDisturbItem(app.open())?.checked).toBeTruthy();
    });

    it("turns it off when on, whether until turned off or for a duration", async () => {
      for (const doNotDisturb of [{ until: null }, { until: IN_AN_HOUR }]) {
        const app = setup({ doNotDisturb });

        clickLabel(app.open(), "Do Not Disturb");
        // oxlint-disable-next-line no-await-in-loop -- one app after another
        await settle();

        expect(app.calls).toStrictEqual(["doNotDisturb off"]);
        expect(doNotDisturbItem(app.open())?.checked).toBeFalsy();
      }
    });

    it("reads it as the menu opens, whatever switched it meanwhile", () => {
      const app = setup();

      app.open();
      app.setDoNotDisturb({ until: IN_AN_HOUR });

      expect(doNotDisturbItem(app.open())?.checked).toBeTruthy();
    });

    it("sets Linux's menu again as it switches", () => {
      const app = setup({ platform: "linux", names: ["Home"] });

      app.tray.update();
      app.setDoNotDisturb({ until: null });

      expect(doNotDisturbItem(app.icon()?.contextMenu)?.checked).toBeTruthy();
      expect(
        app.events.filter((event) => event === "setContextMenu")
      ).toHaveLength(2);
    });

    it("sets Linux's menu again after a switch that fails, which Electron checked on the click", async () => {
      const app = setup({
        platform: "linux",
        names: ["Home"],
        switchFails: true,
      });

      app.tray.update();
      clickLabel(app.icon()?.contextMenu, "Do Not Disturb");
      await settle();
      app.tray.update();

      expect(app.calls).toStrictEqual(["doNotDisturb untilOff"]);
      expect(
        app.events.filter((event) => event === "setContextMenu")
      ).toHaveLength(2);
      expect(doNotDisturbItem(app.icon()?.contextMenu)?.checked).toBeFalsy();
    });

    it("shows it marked Pro, disabled and unchecked on the free version, and runs nothing", async () => {
      const app = setup({ pro: false, doNotDisturb: { until: null } });
      const menu = app.open();

      expect(doNotDisturbItem(menu)).toStrictEqual({
        kind: "checkbox",
        label: "Do Not Disturb (Pro)",
        checked: false,
        enabled: false,
      });

      clickLabel(menu, "Do Not Disturb (Pro)");
      await settle();

      expect(app.calls).toStrictEqual([]);
    });
  });
});
