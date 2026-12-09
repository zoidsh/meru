import type { NotificationConstructorOptions } from "electron";
import { describe, expect, it } from "vitest";

import { createNotifier, toastSoundUrl } from "./notifications.ts";
import type {
  NotificationSystem,
  SystemNotificationEvents,
} from "./notifications.ts";

const SOUND = String.raw`C:\Users\Ada Love\AppData\Roaming\Meru\notification-sounds\welcome-100-1a2b3c4d.wav`;

/** Electron's words for each failure, in English. */
const SETTINGS_REFUSED =
  "Notification failed - Settings prevent the notification from being delivered. (HRESULT: -2143420143)";
const XML_REJECTED = "XML: Invalid XML, ERROR  (HRESULT: -1072897500)";

interface Made {
  options: NotificationConstructorOptions;
  events: SystemNotificationEvents;
  shown: boolean;
  closed: boolean;
}

/** The system's notifications, each kept with what it was made with. */
const fakeSystem = (platform: NodeJS.Platform) => {
  const made: Made[] = [];
  const system: NotificationSystem = {
    platform,
    isSupported: () => true,
    create: (options, events) => {
      const notification: Made = {
        options,
        events,
        shown: false,
        closed: false,
      };

      made.push(notification);

      return {
        show: () => {
          notification.shown = true;
        },
        close: () => {
          notification.closed = true;
        },
      };
    },
  };

  return { system, made };
};

const setup = (platform: NodeJS.Platform = "win32") => {
  const { system, made } = fakeSystem(platform);
  const told: string[] = [];
  const notifier = createNotifier(system);
  const shown = notifier.show(
    {
      title: "Ada",
      body: "Lunch?",
      actions: ["Archive"],
      sound: SOUND,
    },
    {
      onClick: () => told.push("click"),
      onAction: (index) => told.push(`action ${index}`),
      onGone: () => told.push("gone"),
      onSoundFailed: (reason) => told.push(`sound failed: ${reason}`),
    }
  );

  return { made, told, shown };
};

describe(toastSoundUrl, () => {
  it("encodes a space, and leaves characters outside ASCII raw, as Windows resolves them", () => {
    expect(
      toastSoundUrl(String.raw`C:\t3\ud\Mérü data\notification-sounds\a.wav`)
    ).toBe("file:///C:/t3/ud/Mérü%20data/notification-sounds/a.wav");
    expect(toastSoundUrl(String.raw`C:\Users\田中 太郎\a.wav`)).toBe(
      "file:///C:/Users/田中%20太郎/a.wav"
    );
  });

  it("keeps #, % and ? encoded, so none ends the path or reads as an escape", () => {
    expect(toastSoundUrl(String.raw`C:\a#b\100%41\c?d\é.wav`)).toBe(
      "file:///C:/a%23b/100%2541/c%3Fd/é.wav"
    );
  });

  it("is escaped again as the toast's attribute", () => {
    const { system, made } = fakeSystem("win32");

    createNotifier(system).show(
      {
        title: "Ada",
        body: "Lunch?",
        sound: String.raw`C:\Users\A&"é"\a.wav`,
      },
      { onClick: () => {}, onGone: () => {} }
    );

    expect(made[0]?.options.toastXml).toContain(
      '<audio src="file:///C:/Users/A&amp;%22é%22/a.wav"/>'
    );
  });
});

describe(createNotifier, () => {
  it("shows one with a sound on Windows as its own toast XML, with the file's URL and an id its buttons name", () => {
    const { made } = setup();
    const [toast] = made;
    const id = toast?.options.id ?? "";

    expect(made).toHaveLength(1);
    expect(toast?.shown).toBeTruthy();
    expect(Object.keys(toast?.options ?? {}).toSorted()).toStrictEqual([
      "id",
      "toastXml",
    ]);
    expect(toast?.options.toastXml).toContain(
      '<audio src="file:///C:/Users/Ada%20Love/AppData/Roaming/Meru/notification-sounds/welcome-100-1a2b3c4d.wav"/>'
    );
    expect(toast?.options.toastXml).toContain(
      `arguments="type=action&amp;action=0&amp;tag=${id}"`
    );
  });

  it("shows it again silent through the plain options when the toast fails for another reason, and tells the caller its sound is due", () => {
    const { made, told } = setup();

    made[0]?.events.onFailed(XML_REJECTED);

    expect(made[1]?.options).toStrictEqual({
      title: "Ada",
      body: "Lunch?",
      silent: true,
      actions: [{ type: "button", text: "Archive" }],
    });
    expect(made[1]?.shown).toBeTruthy();
    expect(told).toStrictEqual(["sound failed: failed"]);
  });

  it("shows nothing again and is gone when Windows' settings refuse the toast, however the error is worded", () => {
    for (const error of [
      SETTINGS_REFUSED,
      "Benachrichtigung fehlgeschlagen (HRESULT: -2143420143)",
      "0x803E0111",
    ]) {
      const { made, told } = setup();

      made[0]?.events.onFailed(error);

      expect([made.length, told]).toStrictEqual([
        1,
        ["sound failed: settings", "gone"],
      ]);
    }
  });

  it("acts once on a toast that fails twice", () => {
    const { made, told } = setup();

    made[0]?.events.onFailed(XML_REJECTED);
    made[0]?.events.onFailed(XML_REJECTED);

    expect([made.length, told]).toStrictEqual([2, ["sound failed: failed"]]);
  });

  it("is gone once, when the one shown again is, and its events are the caller's", () => {
    const { made, told } = setup();

    made[0]?.events.onFailed(XML_REJECTED);
    made[1]?.events.onAction(0);
    made[1]?.events.onClose();

    expect(told).toStrictEqual(["sound failed: failed", "gone", "action 0"]);
    expect(made[1]?.closed).toBeTruthy();
  });

  it("closes the one shown again, not the toast that failed", () => {
    const { made, told, shown } = setup();

    made[0]?.events.onFailed(XML_REJECTED);
    shown?.close();

    expect([made[0]?.closed, made[1]?.closed]).toStrictEqual([false, true]);
    expect(told).toStrictEqual(["sound failed: failed", "gone"]);
  });

  it("is gone, with no other try, when the one shown again fails too, and says so", () => {
    const { made, told } = setup();

    made[0]?.events.onFailed(XML_REJECTED);
    made[1]?.events.onFailed(SETTINGS_REFUSED);

    expect([made.length, told]).toStrictEqual([
      2,
      ["sound failed: failed", "sound failed: fallbackFailed", "gone"],
    ]);
  });

  it("is gone with no other try when a toast without a sound fails", () => {
    const { system, made } = fakeSystem("win32");
    const told: string[] = [];

    createNotifier(system).show(
      { title: "Ada", body: "Lunch?", silent: true },
      {
        onClick: () => told.push("click"),
        onGone: () => told.push("gone"),
        onSoundFailed: () => told.push("sound failed"),
      }
    );
    made[0]?.events.onFailed(XML_REJECTED);

    expect([made.length, told]).toStrictEqual([1, ["gone"]]);
  });

  it("leaves the sound out elsewhere, showing the plain options", () => {
    const { made } = setup("darwin");

    expect(made[0]?.options).toStrictEqual({
      title: "Ada",
      body: "Lunch?",
      actions: [{ type: "button", text: "Archive" }],
    });
  });
});
