import { BaseWindow, BrowserWindow } from "electron";
import type { WebContents } from "electron";

/**
 * A window views can be put in: the main window or a tab's own. Named by
 * its id alone, so a feature's fake makes one without Electron.
 */
export interface ViewHost {
  readonly hostId: number;
}

export const viewHost = (window: BaseWindow): ViewHost => ({
  hostId: window.id,
});

/** The window, while it is open. */
export const hostWindow = ({ hostId }: ViewHost): BaseWindow | undefined => {
  const window = BaseWindow.fromId(hostId);

  return window && !window.isDestroyed() ? window : undefined;
};

/**
 * The id of the window whose content view `handle` names, as
 * `getNativeWindowHandle()` gives it; none for a window not Meru's.
 */
export const windowIdOfHandle = (handle: Buffer) =>
  BaseWindow.getAllWindows().find(
    (window) =>
      !window.isDestroyed() && window.getNativeWindowHandle().equals(handle)
  )?.id;

/** The window a web contents shows in: its own, or the one its view is put in. */
export const windowOf = (contents: WebContents) =>
  BrowserWindow.fromWebContents(contents) ??
  BaseWindow.getAllWindows().find((window) =>
    window.contentView.children.some(
      (view) => "webContents" in view && view.webContents === contents
    )
  );
