import { describe, expect, it } from "vitest";

import type { SoundRequest } from "#contract/shell-sound.ts";
import { entitledSetting } from "#core/entitled-settings.ts";
import { recordInto, silentLog } from "#core/log.fake.ts";
import type { QuietWindow } from "#core/notification-gate.ts";
import { createInitialSettings, readSetting } from "#core/settings.ts";
import type { Settings } from "#core/settings.ts";
import type { DoNotDisturb } from "#core/state.ts";
import type {
  NotificationContent,
  NotificationEvents,
  Notifier,
} from "#platform/notifications.ts";

import { createDownloadNotifications } from "./download-notifications.ts";
import { createSoundingNotifier } from "./notification-sounds.ts";

interface Shown extends NotificationContent {
  events: NotificationEvents;
}

// Tuesday 17 November 2026, 14:00 by the local clock.
const NOW = new Date(2026, 10, 17, 14);

const setup = ({
  isMacOS = true,
  quiet = false,
  free = false,
  quietHours = [] as QuietWindow[],
  doNotDisturb = undefined as DoNotDisturb | undefined,
  settings: changed = {} as Partial<Settings>,
} = {}) => {
  const shown: Shown[] = [];
  const played: SoundRequest[] = [];
  const shownFiles: string[] = [];
  const openedFiles: string[] = [];
  const logs: string[] = [];
  let settings: Settings = { ...createInitialSettings(), ...changed };
  let clock = NOW;
  let listed = 0;
  let asleep = false;
  const notifier: Notifier = {
    show: (content, events) => {
      shown.push({ ...content, events });

      return { close: () => {} };
    },
  };
  const notifications = createDownloadNotifications({
    // The one every notification shares, as main wires it.
    notifier: createSoundingNotifier({
      notifier,
      setting: (key, profileId) =>
        entitledSetting(
          key,
          readSetting(settings, key, "darwin", profileId),
          () => !free
        ),
      now: () => clock,
      output: {
        quiet,
        play: (request) => {
          played.push(request);
        },
      },
      asleep: () => asleep,
      log: silentLog,
    }),
    isMacOS,
    enabled: () => readSetting(settings, "downloadsNotification", "darwin"),
    click: () => readSetting(settings, "downloadsNotificationClick", "darwin"),
    quietHours: () => quietHours,
    doNotDisturb: () => doNotDisturb,
    now: () => clock,
    showInFolder: (id) => {
      shownFiles.push(id);
    },
    openFile: (id) => {
      openedFiles.push(id);
    },
    showList: () => {
      listed += 1;
    },
    log: recordInto(logs),
  });

  return {
    notifications,
    shown,
    played,
    shownFiles,
    openedFiles,
    change: (next: Partial<Settings>) => {
      settings = { ...settings, ...next };
    },
    logs,
    listed: () => listed,
    pass: (milliseconds: number) => {
      clock = new Date(clock.getTime() + milliseconds);
    },
    suspend: () => {
      asleep = true;
    },
  };
};

const text = ({ title, body, actions, silent }: NotificationContent) => ({
  title,
  body,
  actions,
  silent,
});

describe(createDownloadNotifications, () => {
  it("tells of no download, finished or failed, while the system sleeps, and plays nothing", () => {
    const { notifications, shown, played, suspend } = setup();

    suspend();
    notifications.ended({ id: "d1", fileName: "report.pdf", end: "completed" });
    notifications.ended({ id: "d2", fileName: "photo.jpg", end: "failed" });

    expect([shown, played]).toStrictEqual([[], []]);
  });

  it("tells of a finished download by its name, choosing it or its button showing the file in its folder", () => {
    const { notifications, shown, shownFiles } = setup();

    notifications.ended({ id: "d1", fileName: "report.pdf", end: "completed" });
    shown[0]?.events.onClick();
    shown[0]?.events.onAction?.(0);

    expect([shown.map(text), shownFiles]).toStrictEqual([
      [
        {
          title: "Downloaded report.pdf",
          body: "",
          actions: ["Show in Finder"],
          // Meru's own sound plays in place of the system's.
          silent: true,
        },
      ],
      ["d1", "d1"],
    ]);
  });

  it("opens the file in its default app on a click or its Open button when the setting says so, read as the download ends", () => {
    const { notifications, shown, shownFiles, openedFiles, change } = setup({
      settings: { downloadsNotificationClick: "openFile" },
    });

    notifications.ended({ id: "d1", fileName: "report.pdf", end: "completed" });
    change({ downloadsNotificationClick: "showInFolder" });
    shown[0]?.events.onClick();
    shown[0]?.events.onAction?.(0);

    expect([
      shown.map(text)[0]?.actions,
      openedFiles,
      shownFiles,
    ]).toStrictEqual([["Open"], ["d1", "d1"], []]);
  });

  it("shows the file in its folder for a value it cannot read, as by default", () => {
    const { notifications, shown, shownFiles, openedFiles } = setup({
      settings: {
        downloadsNotificationClick: "launch" as unknown as "openFile",
      },
    });

    notifications.ended({ id: "d1", fileName: "report.pdf", end: "completed" });
    shown[0]?.events.onClick();

    expect([openedFiles, shownFiles]).toStrictEqual([[], ["d1"]]);
  });

  it("names the button Show in folder off macOS", () => {
    const { notifications, shown } = setup({ isMacOS: false });

    notifications.ended({ id: "d1", fileName: "report.pdf", end: "completed" });

    expect(shown.map(({ actions }) => actions)).toStrictEqual([
      ["Show in folder"],
    ]);
  });

  it("tells of a failed download with its name, choosing it showing the list, and of a cancelled one nothing", () => {
    const { notifications, shown, listed } = setup();

    notifications.ended({ id: "d1", fileName: "minutes.pdf", end: "failed" });
    notifications.ended({ id: "d2", fileName: "backup.zip", end: "cancelled" });
    shown[0]?.events.onClick();

    expect([shown.map(text), listed()]).toStrictEqual([
      [
        {
          title: "Download failed",
          body: "minutes.pdf",
          actions: undefined,
          silent: true,
        },
      ],
      1,
    ]);
  });

  it("plays the sound of every notification that is not new mail, at the sounds' volume, once for downloads ending together", () => {
    const { notifications, played, pass } = setup({
      settings: {
        otherNotificationSound: "glint",
        notificationSoundVolume: 0.4,
      },
    });

    notifications.ended({ id: "d1", fileName: "a.pdf", end: "completed" });
    notifications.ended({ id: "d2", fileName: "b.pdf", end: "failed" });
    pass(5000);
    notifications.ended({ id: "d3", fileName: "c.pdf", end: "completed" });

    expect(played).toStrictEqual([
      { sound: "glint", volume: 0.4 },
      { sound: "glint", volume: 0.4 },
    ]);
  });

  it("plays the free version's default in place of a chosen sound, the system's sound for System, and none for None", () => {
    const free = setup({
      free: true,
      settings: { otherNotificationSound: "glint" },
    });
    const system = setup({ settings: { otherNotificationSound: "system" } });
    const none = setup({ settings: { otherNotificationSound: "none" } });

    for (const { notifications } of [free, system, none]) {
      notifications.ended({ id: "d1", fileName: "a.pdf", end: "completed" });
    }

    expect(
      [free, system, none].map(({ shown, played }) => [
        shown.map(({ silent }) => silent),
        played,
      ])
    ).toStrictEqual([
      [[true], [{ sound: "nod", volume: 1 }]],
      [[false], []],
      [[true], []],
    ]);
  });

  it("is silent where every notification is", () => {
    const { notifications, shown } = setup({
      quiet: true,
      settings: { otherNotificationSound: "system" },
    });

    notifications.ended({ id: "d1", fileName: "a.pdf", end: "completed" });

    expect(shown.map(({ silent }) => silent)).toStrictEqual([true]);
  });

  it("tells nothing and plays nothing with its switch off, or while Do Not Disturb or quiet hours hold, which it logs", () => {
    const held = [
      setup({ settings: { downloadsNotification: false } }),
      setup({ doNotDisturb: { until: null } }),
      setup({ quietHours: [{ start: "13:00", end: "15:00" }] }),
    ];

    for (const { notifications } of held) {
      notifications.ended({ id: "d1", fileName: "a.pdf", end: "completed" });
      notifications.ended({ id: "d2", fileName: "b.pdf", end: "failed" });
    }

    expect(
      held.map(({ shown, played, logs }) => [shown.length, played, logs])
    ).toStrictEqual(
      ["off", "doNotDisturb", "quietHours"].map((reason) => [
        0,
        [],
        [
          `download-notification-held reason=${reason}`,
          `download-notification-held reason=${reason}`,
        ],
      ])
    );
  });
});
