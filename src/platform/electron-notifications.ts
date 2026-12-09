import { Notification } from "electron";

import type { NotificationSystem } from "./notifications.ts";

/** Electron's notifications, which `createNotifier` shows. */
export const electronNotifications = (): NotificationSystem => ({
  platform: process.platform,
  isSupported: () => Notification.isSupported(),
  create: (options, { onShow, onClick, onAction, onClose, onFailed }) => {
    const notification = new Notification(options);

    // On Windows only after `Show` succeeded; a refused toast fails instead.
    notification.once("show", onShow);
    notification.once("click", onClick);
    notification.once("action", ({ actionIndex }) => {
      onAction(actionIndex);
    });
    notification.once("close", onClose);
    notification.once("failed", onFailed);

    return notification;
  },
});
