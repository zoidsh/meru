import { Notification } from "electron";

import type { NotificationSystem } from "./notifications.ts";

/** Electron's notifications, which `createNotifier` shows. */
export const electronNotifications = (): NotificationSystem => ({
  platform: process.platform,
  isSupported: () => Notification.isSupported(),
  create: (options, { onClick, onAction, onClose, onFailed }) => {
    const notification = new Notification(options);

    notification.once("click", onClick);
    notification.once("action", ({ actionIndex }) => {
      onAction(actionIndex);
    });
    notification.once("close", onClose);
    notification.once("failed", (_event, error) => {
      onFailed(error);
    });

    return notification;
  },
});
