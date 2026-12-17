import type { Platform } from "#core/platform.ts";

/**
 * F10 and a tap of Alt, off macOS, as requests for the menu of the window
 * they were pressed in, counted per window, which that window's menu button
 * opens under itself as each arrives. Only a window some caller of `serve`
 * names takes the keys; every other, such as a page's pop-up, leaves them
 * to its page, having no menu button.
 */
export const createMenuKeys = ({
  platform,
  watch,
}: {
  platform: Platform;
  /** Tells of each such key by its window's id; true takes the key. */
  watch: (open: (windowId: number | undefined) => boolean) => void;
}) => {
  const requests = new Map<number, number>();
  const served: ((windowId: number) => boolean)[] = [];
  const listeners = new Set<() => void>();

  if (platform !== "darwin") {
    watch((windowId) => {
      if (
        windowId === undefined ||
        !served.some((hasMenu) => hasMenu(windowId))
      ) {
        return false;
      }

      requests.set(windowId, (requests.get(windowId) ?? 0) + 1);

      for (const listener of listeners) {
        listener();
      }

      return true;
    });
  }

  return {
    /** Takes the keys in each window `hasMenu` says draws a menu button. */
    serve: (hasMenu: (windowId: number) => boolean) => {
      served.push(hasMenu);
    },
    /** How many times the keys have asked for the window's menu. */
    requests: (windowId: number | undefined) =>
      windowId === undefined ? 0 : (requests.get(windowId) ?? 0),
    onChange: (listener: () => void) => {
      listeners.add(listener);
    },
  };
};

export type MenuKeys = ReturnType<typeof createMenuKeys>;
