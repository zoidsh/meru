import { contextBridge, ipcRenderer } from "electron";

import {
  GOOGLE_APP_CHANNELS,
  GOOGLE_APP_TEXT_MAX,
} from "#contract/google-app-channels.ts";
import type { GoogleAppNotification } from "#contract/google-app-channels.ts";

/**
 * Puts Meru's notifications in the page's place of the web's: both ways a page
 * shows one, `new Notification` and a registration's `showNotification`, hand
 * it to main instead, while the page has the permission. Electron never shows
 * a registration's, and main refuses Chromium's own, so this is the only way
 * one shows. The permission the page reads is still Chromium's, which main's
 * check answers.
 *
 * Run in the page's own world, where its calls land, from its source: it may
 * use nothing but its arguments.
 */
const takeOver = (
  forward: (notification: GoogleAppNotification) => void,
  max: number
) => {
  const native = window.Notification;
  const granted = () => native.permission === "granted";
  const text = (value: unknown) =>
    typeof value === "string" ? value.slice(0, max) : undefined;
  const take = (title: unknown, options: NotificationOptions | undefined) => {
    forward({
      title: String(title).slice(0, max),
      body: text(options?.body),
      tag: text(options?.tag),
      silent: options?.silent === true,
      requireInteraction: options?.requireInteraction === true,
    });
  };

  class Notification extends EventTarget {
    static get permission() {
      return native.permission;
    }

    // Meru shows it unasked; the answer is whatever main's check gave, also
    // to the callback older pages pass.
    static requestPermission(answered?: NotificationPermissionCallback) {
      const { permission } = native;

      if (typeof answered === "function") {
        queueMicrotask(() => {
          answered(permission);
        });
      }

      return Promise.resolve(permission);
    }

    readonly title: string;
    readonly body: string;
    readonly tag: string;

    constructor(title: string, options?: NotificationOptions) {
      super();
      this.title = String(title);
      this.body = options?.body ?? "";
      this.tag = options?.tag ?? "";

      if (granted()) {
        take(title, options);
      }
    }

    // Meru's stays until the person dismisses it, or the tag's next replaces it.
    // oxlint-disable-next-line class-methods-use-this, no-empty-function -- the page may call it
    close() {}
  }

  window.Notification = Notification as unknown as typeof window.Notification;
  ServiceWorkerRegistration.prototype.showNotification = (title, options) => {
    if (!granted()) {
      return Promise.reject(
        new TypeError(
          "No notification permission has been granted for this origin."
        )
      );
    }

    take(title, options);

    return Promise.resolve();
  };
};

contextBridge.executeInMainWorld({
  func: takeOver,
  args: [
    (notification: GoogleAppNotification) => {
      ipcRenderer.send(GOOGLE_APP_CHANNELS.notification, notification);
    },
    GOOGLE_APP_TEXT_MAX,
  ],
});
