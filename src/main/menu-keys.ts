import type { Platform } from "#core/platform.ts";
import type { ViewHost } from "#platform/view-host.ts";

/**
 * F10 and a tap of Alt, off macOS, as requests for the application menu in
 * the main window, which its titlebar's menu button opens under itself as
 * each arrives. Every other window leaves the keys to its page, having no
 * menu button.
 */
export const createMenuKeys = ({
  platform,
  mainWindow,
  watch,
}: {
  platform: Platform;
  mainWindow: ViewHost;
  /** Tells of each such key by its window's id; true takes the key. */
  watch: (open: (windowId: number | undefined) => boolean) => void;
}) => {
  let requests = 0;
  const listeners = new Set<() => void>();

  if (platform !== "darwin") {
    watch((windowId) => {
      if (windowId !== mainWindow.hostId) {
        return false;
      }

      requests += 1;

      for (const listener of listeners) {
        listener();
      }

      return true;
    });
  }

  return {
    requests: () => requests,
    onChange: (listener: () => void) => {
      listeners.add(listener);
    },
  };
};
