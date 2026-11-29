import { webContents } from "electron";
import type { WebContents } from "electron";

/** What a page's main frame and its debugger did, as main tracks them. */
export type PageEvent =
  /** The main frame committed a new document at `url`. */
  | { kind: "navigated"; url: string }
  /** The main frame started, or was redirected on, its way to `url`. */
  | { kind: "leaving"; url: string }
  /** The debugger detached without main asking, for `reason`. */
  | { kind: "detached"; reason: string };

/**
 * Chromium's DevTools protocol on a page Meru shows, by web contents, through
 * Electron's `webContents.debugger`, which opens no port.
 */
export interface PageDebuggers {
  /**
   * Tells `listener` of each event of the web contents until what it
   * returns is called; nothing when the web contents is gone.
   */
  watch: (
    webContentsId: number,
    listener: (event: PageEvent) => void
  ) => (() => void) | undefined;
  /** Where its main frame is now, if it is still there. */
  url: (webContentsId: number) => string | undefined;
  /** Throws when it cannot: another debugger is attached, or it is gone. */
  attach: (webContentsId: number) => void;
  /** Rejects when the command fails or the web contents is gone. */
  sendCommand: (
    webContentsId: number,
    method: string,
    params?: Record<string, unknown>
  ) => Promise<unknown>;
  /** Does nothing when no debugger is attached, or it is gone. */
  detach: (webContentsId: number) => void;
  /** Answers the key that removes it; lasts the main frame's document. */
  insertCSS: (webContentsId: number, css: string) => Promise<string>;
  removeInsertedCSS: (webContentsId: number, key: string) => Promise<void>;
}

const live = (webContentsId: number): WebContents | undefined => {
  const contents = webContents.fromId(webContentsId);

  return contents && !contents.isDestroyed() ? contents : undefined;
};

const gone = (webContentsId: number) =>
  new Error(`Web contents ${webContentsId} is gone`);

export const createPageDebuggers = (): PageDebuggers => ({
  watch: (webContentsId, listener) => {
    const contents = live(webContentsId);

    if (!contents) {
      return;
    }

    const navigated = (_event: unknown, url: string) => {
      listener({ kind: "navigated", url });
    };
    const leaving = (
      details: Electron.Event<{
        url: string;
        isMainFrame: boolean;
        isSameDocument?: boolean;
      }>
    ) => {
      if (details.isMainFrame && details.isSameDocument !== true) {
        listener({ kind: "leaving", url: details.url });
      }
    };
    const detached = (_event: unknown, reason: string) => {
      listener({ kind: "detached", reason });
    };

    contents.on("did-navigate", navigated);
    contents.on("did-start-navigation", leaving);
    contents.on("did-redirect-navigation", leaving);
    contents.debugger.on("detach", detached);

    return () => {
      if (!contents.isDestroyed()) {
        contents.off("did-navigate", navigated);
        contents.off("did-start-navigation", leaving);
        contents.off("did-redirect-navigation", leaving);
        contents.debugger.off("detach", detached);
      }
    };
  },
  url: (webContentsId) => live(webContentsId)?.getURL(),
  attach: (webContentsId) => {
    const contents = live(webContentsId);

    if (!contents) {
      throw gone(webContentsId);
    }

    contents.debugger.attach();
  },
  sendCommand: async (webContentsId, method, params) => {
    const contents = live(webContentsId);

    if (!contents) {
      throw gone(webContentsId);
    }

    return (await contents.debugger.sendCommand(method, params)) as unknown;
  },
  detach: (webContentsId) => {
    const contents = live(webContentsId);

    if (contents?.debugger.isAttached()) {
      contents.debugger.detach();
    }
  },
  insertCSS: async (webContentsId, css) => {
    const contents = live(webContentsId);

    if (!contents) {
      throw gone(webContentsId);
    }

    return await contents.insertCSS(css);
  },
  removeInsertedCSS: async (webContentsId, key) => {
    await live(webContentsId)?.removeInsertedCSS(key);
  },
});
