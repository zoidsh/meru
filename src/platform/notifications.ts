import { pathToFileURL } from "node:url";

import type { NotificationConstructorOptions } from "electron";

import { escapeNotificationMarkup } from "#core/notifications.ts";
import { toastXml } from "#core/toast-xml.ts";

/** Plain text, which the system shows as text. */
export interface NotificationContent {
  title: string;
  /** Shown on macOS alone. */
  subtitle?: string;
  body: string;
  /** Labels of its buttons, in order. */
  actions?: readonly string[];
  /** Shown with no sound of the system's. */
  silent?: boolean;
  /**
   * The path of a WAV the system plays with it in place of its own sound, on
   * Windows alone, which plays none while Do Not Disturb is on.
   */
  sound?: string;
  /**
   * Kept until it is dismissed, where the system lets an app choose: Windows
   * and Linux. macOS leaves it to the person's alert style.
   */
  timeoutType?: "never";
}

export interface NotificationEvents {
  onClick: () => void;
  /** The index in `actions` of the button pressed, after which it closes. */
  onAction?: (index: number) => void;
  /** Once, as it is clicked, closed or fails, after which nothing comes of it. */
  onGone: () => void;
  /**
   * The one with a `sound` failed and was shown again silent, without it:
   * told `true` once that one shows, so its sound is the caller's to play,
   * or `false` when it fails too, as it does while the person has switched
   * the app's notifications off, so no sound is due.
   */
  onSoundFailed?: (shown: boolean) => void;
}

export interface ShownNotification {
  close: () => void;
}

export interface Notifier {
  /** Nothing where the system has no notifications. */
  show: (
    content: NotificationContent,
    events: NotificationEvents
  ) => ShownNotification | undefined;
}

/**
 * At most this many are held at once, the oldest closed past it, so ones the
 * system never reports closed cannot pile up.
 */
const MOST_HELD = 100;

/**
 * Holds each shown notification until it is clicked, closed or fails, since
 * Electron holds them weakly and one collected early loses its click.
 */
const createHolder = <Held>(closeHeld: (held: Held) => void) => {
  const held = new Map<Held, () => void>();

  const release = (notification: Held) => {
    const gone = held.get(notification);

    if (gone) {
      held.delete(notification);
      gone();
    }
  };

  return {
    hold: (notification: Held, onGone: () => void) => {
      held.set(notification, onGone);

      for (const oldest of held.keys()) {
        if (held.size <= MOST_HELD) {
          break;
        }

        release(oldest);
        closeHeld(oldest);
      }
    },
    release,
  };
};

const plainOptions = (
  platform: NodeJS.Platform,
  { actions, sound: _sound, ...shown }: NotificationContent
): NotificationConstructorOptions => ({
  ...shown,
  // Only Linux's servers read a body as markup.
  ...(platform === "linux"
    ? { body: escapeNotificationMarkup(shown.body) }
    : {}),
  ...(actions
    ? { actions: actions.map((text) => ({ type: "button", text })) }
    : {}),
});

/**
 * Electron puts a sound on a toast only through `toastXml`, which replaces
 * every other option, so the toast is built as Electron would build it.
 */
const toastOptions = (
  content: NotificationContent,
  sound: string
): NotificationConstructorOptions => {
  const id = crypto.randomUUID();

  return {
    id,
    toastXml: toastXml({
      id,
      title: content.title,
      body: content.body,
      actions: content.actions,
      timeoutType: content.timeoutType,
      audio: toastSoundUrl(sound),
    }),
  };
};

/**
 * The `file:` URL of a Windows path as a toast's `<audio src>` reads it:
 * Windows plays its default sound for a percent-encoded character outside
 * ASCII, so those stay raw, while a space, `#`, `%` and `?` stay encoded.
 * `pathToFileURL` encodes each such character whole, so a run of encoded
 * bytes from 0x80 up is always whole UTF-8.
 */
export const toastSoundUrl = (path: string) =>
  pathToFileURL(path, { windows: true }).href.replaceAll(
    /(?:%[89A-F][\dA-F])+/giu,
    (run) => decodeURIComponent(run)
  );

/** What the system tells of one notification, each at most once. */
export interface SystemNotificationEvents {
  onShow: () => void;
  onClick: () => void;
  onAction: (index: number) => void;
  onClose: () => void;
  onFailed: () => void;
}

export interface SystemNotification {
  show: () => void;
  close: () => void;
}

/** The system's notifications, Electron's in the app, taken as an argument so tests can fake them. */
export interface NotificationSystem {
  platform: NodeJS.Platform;
  isSupported: () => boolean;
  create: (
    options: NotificationConstructorOptions,
    events: SystemNotificationEvents
  ) => SystemNotification;
}

export const createNotifier = (system: NotificationSystem): Notifier => {
  const holder = createHolder<SystemNotification>((notification) => {
    notification.close();
  });

  return {
    show: (content, { onClick, onAction, onGone, onSoundFailed }) => {
      if (!system.isSupported()) {
        return;
      }

      let current: SystemNotification;

      const present = (
        options: NotificationConstructorOptions,
        {
          replaceOnFailure,
          onShown,
          onFailed,
        }: {
          /** Another takes its place when it fails, so it is not gone. */
          replaceOnFailure?: boolean;
          onShown?: () => void;
          onFailed?: () => void;
        } = {}
      ) => {
        let replaced = false;
        const notification = system.create(options, {
          onShow: () => {
            onShown?.();
          },
          onClick: () => {
            holder.release(notification);
            onClick();
          },
          onAction: (index) => {
            holder.release(notification);
            notification.close();
            onAction?.(index);
          },
          onClose: () => {
            holder.release(notification);
          },
          onFailed: () => {
            replaced = replaceOnFailure === true;
            holder.release(notification);
            onFailed?.();
          },
        });

        current = notification;
        holder.hold(notification, () => {
          if (!replaced) {
            onGone();
          }
        });
        notification.show();
      };

      if (system.platform === "win32" && content.sound) {
        // A toast that failed was never shown, so its sound never played.
        present(toastOptions(content, content.sound), {
          replaceOnFailure: true,
          onFailed: () => {
            present(
              plainOptions(system.platform, { ...content, silent: true }),
              {
                onShown: () => onSoundFailed?.(true),
                onFailed: () => onSoundFailed?.(false),
              }
            );
          },
        });
      } else {
        present(plainOptions(system.platform, content));
      }

      return {
        close: () => {
          holder.release(current);
          current.close();
        },
      };
    },
  };
};

/** One the end-to-end build has captured in place of showing it. */
interface CapturedNotification extends NotificationContent {
  /** Whether it is still where the system would show it. */
  shown: boolean;
  click: () => void;
  /** Presses the button at `index` in `actions`. */
  act: (index: number) => void;
}

/**
 * The end-to-end build's notifier, which never puts one on the desktop. Each
 * is kept on the main process's global under `meruTestNotifications`, where
 * a test reads and clicks it.
 */
export const createCapturedNotifier = (): Notifier => {
  const captured: CapturedNotification[] = [];
  const holder = createHolder<CapturedNotification>((notification) => {
    notification.shown = false;
  });

  Reflect.set(globalThis, "meruTestNotifications", captured);

  return {
    show: (content, { onClick, onAction, onGone }) => {
      const notification: CapturedNotification = {
        ...content,
        shown: true,
        click: () => {
          if (notification.shown) {
            notification.shown = false;
            holder.release(notification);
            onClick();
          }
        },
        act: (index) => {
          if (notification.shown) {
            notification.shown = false;
            holder.release(notification);
            onAction?.(index);
          }
        },
      };

      captured.push(notification);
      holder.hold(notification, onGone);

      return {
        close: () => {
          notification.shown = false;
          holder.release(notification);
        },
      };
    },
  };
};
