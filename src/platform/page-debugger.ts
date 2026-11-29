import { webContents } from "electron";
import type { WebContents } from "electron";

/** What a page's main frame and its debugger did, as main tracks them. */
export type PageEvent =
  /** The main frame committed a new document at `url`. */
  | { kind: "navigated"; url: string }
  /** The main frame started, or was redirected on, its way to `url`. */
  | { kind: "leaving"; url: string }
  /** The main frame's navigation failed, and an error page took its place. */
  | { kind: "failed" }
  /** The page stopped loading, whether or not a navigation committed. */
  | { kind: "stopped" }
  /** The debugger detached without main asking, for `reason`. */
  | { kind: "detached"; reason: DetachReason };

/** Why Chromium let a debugger go, as Electron words it, by what main logs. */
const DETACH_REASONS = {
  canceled_by_user: "canceled_by_user",
  replaced_with_devtools: "replaced_with_devtools",
  "Render process gone.": "render_process_gone",
} as const;

export type DetachReason =
  | (typeof DETACH_REASONS)[keyof typeof DETACH_REASONS]
  | "other";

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
    // Electron tells of a committed error page by this event alone.
    const failed = (
      _event: unknown,
      _code: number,
      _description: string,
      _url: string,
      isMainFrame: boolean
    ) => {
      if (isMainFrame) {
        listener({ kind: "failed" });
      }
    };
    const stopped = () => {
      listener({ kind: "stopped" });
    };
    const detached = (_event: unknown, reason: string) => {
      // Electron sends this as a closing web contents goes, before
      // `destroyed`, and the page is forgotten with it.
      if (reason === "target closed") {
        return;
      }

      listener({
        kind: "detached",
        reason: Object.hasOwn(DETACH_REASONS, reason)
          ? DETACH_REASONS[reason as keyof typeof DETACH_REASONS]
          : "other",
      });
    };

    contents.on("did-navigate", navigated);
    contents.on("did-start-navigation", leaving);
    contents.on("did-redirect-navigation", leaving);
    contents.on("did-fail-provisional-load", failed);
    contents.on("did-stop-loading", stopped);
    contents.debugger.on("detach", detached);

    return () => {
      if (!contents.isDestroyed()) {
        contents.off("did-navigate", navigated);
        contents.off("did-start-navigation", leaving);
        contents.off("did-redirect-navigation", leaving);
        contents.off("did-fail-provisional-load", failed);
        contents.off("did-stop-loading", stopped);
        contents.debugger.off("detach", detached);
      }
    };
  },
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
