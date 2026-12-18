import { BrowserWindow, WebContentsView } from "electron";
import type { BaseWindow, WebContents } from "electron";

import type { KeyInput } from "#core/accelerator.ts";
import type { FrameNavigation } from "#core/clipped-messages.ts";
import type { FoundInPage } from "#core/find.ts";
import type { Rectangle } from "#core/window-bounds.ts";
import type { WindowOpenAsk } from "#core/window-open.ts";

import { hostWindow } from "./view-host.ts";
import type { ViewHost } from "./view-host.ts";
import { isolatedZoom } from "./zoom.ts";

/** What the view's page did, as Meru tracks it. */
export type ContentViewEvent =
  /** The main frame finished loading; an error page's finish follows a failure. */
  | { kind: "loaded" }
  /** Any load, the first or a later one, started or stopped. */
  | { kind: "load-started" }
  | { kind: "load-stopped" }
  | { kind: "failed-to-load"; code: number; name: string; url: string }
  | { kind: "crashed"; reason: string }
  /** The main frame went to `url`, within its document or to a new one. */
  | { kind: "navigated"; url: string; inPage?: boolean }
  | { kind: "titled"; title: string };

// The page cancelling a load it started itself, which is no failure.
const ERR_ABORTED = -3;

export interface ContentViewOptions {
  /** The session's partition, which the page and every window it opens share. */
  partition: string;
  /** A preload for the view's own documents. */
  preload?: string;
  /** The page plays no sound, from creation, whatever it loads. */
  muted?: boolean;
  /**
   * Whether the view has Electron's old paste, `document.execCommand("paste")`.
   * It is on for the whole view: Electron lets any frame in it paste after a
   * click in that frame without asking, and the session's check of
   * `deprecated-sync-clipboard-read` decides only a paste with no click.
   */
  deprecatedPaste?: boolean;
  /**
   * Whether a window the page, or a window it opened, opens at `url` has the
   * old paste too, on the same terms as the view.
   */
  childPastes?: (url: string) => boolean;
  /** The zoom factor its first page shows at; see `setZoomFactor`. */
  zoomFactor: number;
  /**
   * Whether Chromium slows the page's timers while it is hidden. Off, the
   * whole window keeps drawing frames while the view is in it.
   */
  backgroundThrottling: boolean;
  /**
   * The preload of a window the page, or a window it opened, opens at `url`,
   * if any: Electron gives a child only the security preferences it inherits
   * and the options its open handler names, so none of the view's own.
   */
  childPreload?: (url: string) => string | undefined;
  /**
   * The zoom factor of a window the page, or a window it opened, shows at
   * `url`, asked as it opens and at each new document it loads.
   */
  childZoomFactor: (url: string) => number;
  /**
   * Told after a window the page, or a window it opened, shows sets its
   * factor for a new document, which may change whether it zooms.
   */
  onWindowNavigated: () => void;
  /**
   * Answers each window the page asks to open, and each one a window it opened
   * asks for in turn. An allowed one opens in the session as a window of its
   * own, never attached to the view's, so hiding that leaves it; it closes
   * with the view. One answered with a download is downloaded by the page
   * that asked, and opens nothing. A blank one waits hidden, as
   * `BlankWindowAnswer` says.
   */
  onWindowOpen: (url: string, asked?: WindowOpenAsk) => WindowOpenAnswer;
  /**
   * Answers each place a window the page opened is about to go, its first
   * load and redirects included; a refused one stays where it was.
   */
  onChildNavigation: (url: string) => "allow" | "deny";
  /**
   * Answers each place a frame of the view's own page is about to go, its
   * first load and redirects included; a refused one stays where it was.
   * Every frame may go anywhere without it.
   */
  onFrameNavigation?: (navigation: FrameNavigation) => "allow" | "deny";
  /**
   * Answers each server redirect of the view's main frame with the URL to
   * load in its place, if any; without an answer it goes where it was sent.
   */
  onMainFrameRedirect?: (url: string) => string | undefined;
  /**
   * Asked when the page's `beforeunload` asks to stay, which with no answer
   * cancels the load and shows nothing; `true` lets the page unload anyway.
   */
  letsUnload?: () => boolean;
  /** Child windows show without activating the app, as the shell window does. */
  background: boolean;
  /**
   * The path of the icon of each window the page, or a window it opened,
   * opens, which only Linux is given.
   */
  windowIcon?: string;
  /**
   * Told of the view's webContents and of each child window's as it is
   * created, a window with the URL it was opened for; what it returns is
   * called when that webContents is destroyed.
   */
  onWebContents: (
    webContentsId: number,
    kind: "content-view" | "child-window",
    openedAt?: string
  ) => () => void;
  /** Told of the view's own page, never of its child windows'. */
  onEvent: (event: ContentViewEvent) => void;
  /**
   * Hears each key before the page does, in the view's page, with the id of
   * its web contents; one it says it handled goes no further, to the page or
   * to the application menu.
   */
  onKey: (input: KeyInput, webContentsId: number) => boolean;
  /** As `onKey`, for each key in every window the page opens. */
  onWindowKey: (input: KeyInput, webContentsId: number) => boolean;
  /**
   * Told of each notch of Ctrl with the wheel over the view's page or a
   * window it opens, on Windows and Linux, with the id of the web contents
   * under it; the page's own zoom does not change.
   */
  onWheelZoom: (change: "in" | "out", webContentsId: number) => void;
  /**
   * Told when the page gains keyboard focus, for any reason: a page can take
   * it as it first loads.
   */
  onFocus: () => void;
  /** Told when the person presses on the page, by mouse or by touch. */
  onPointerDown: () => void;
  /**
   * Told of each answer to a search `find` asked; an earlier search's can
   * come late, or never once a later one is asked.
   */
  onFound: (result: FoundInPage) => void;
}

/**
 * A pop-up the page opened blank, to send somewhere by script. It is made
 * hidden and takes no focus; `hold` is told of it as it is made, with a way
 * to close it that answers whether it was still open, and answers its first
 * navigation as a window asked for at that URL is answered: an allowed one is
 * shown and kept, anything else closes it, a download downloaded by the page
 * that opened it.
 */
export interface BlankWindowAnswer {
  hold: (
    close: () => boolean
  ) => (url: string) => "allow" | "deny" | "download";
}

export type WindowOpenAnswer =
  | "allow"
  | "deny"
  | "download"
  | BlankWindowAnswer;

export interface FindOptions {
  /** Starts a new search; without it, steps to the next or previous match. */
  findNext: boolean;
  forward: boolean;
}

/** Where the page can go in its history, and whether it is loading now. */
export interface Navigation {
  canGoBack: boolean;
  canGoForward: boolean;
  loading: boolean;
}

export interface ContentView {
  setBounds: (bounds: Rectangle) => void;
  /** Rounds all four corners, clipping the page. */
  setBorderRadius: (radius: number) => void;
  /** Rejects when the load does not commit. */
  loadURL: (url: string) => Promise<void>;
  /** Loads the page it shows again. */
  reload: () => void;
  /** Each does nothing where the history has no page that way. */
  goBack: () => void;
  goForward: () => void;
  /** Stops the load in progress, if any. */
  stop: () => void;
  navigation: () => Navigation;
  /** Where the main frame is now. */
  url: () => string;
  /** Whether the page is playing sound now. */
  audible: () => boolean;
  /**
   * Runs an expression in the page's own world and answers its value. The
   * page owns that world, so the expression is a constant, never built from
   * anything, and what it answers is checked as the page's word.
   */
  evaluate: (expression: string) => Promise<unknown>;
  /** Hidden, the page stays loaded. */
  setVisible: (visible: boolean) => void;
  /** Whether Chromium slows the page's timers while it is hidden, from now on. */
  setBackgroundThrottling: (throttled: boolean) => void;
  /**
   * Gives the page keyboard focus. Electron brings the window forward and
   * activates the app with it on macOS and Linux, so only once it is focused.
   */
  focus: () => void;
  /**
   * Searches the page for `term`, highlighting each match and scrolling to
   * the active one, and answers the id `onFound` gives its answer.
   */
  findInPage: (term: string, options: FindOptions) => number;
  /**
   * Ends the search and clears its highlights; `keepSelection` leaves the
   * active match selected in the page.
   */
  stopFindInPage: (keepSelection: boolean) => void;
  /** Zooms this page alone, until set again; a navigation keeps it. */
  setZoomFactor: (factor: number) => void;
  /**
   * Puts the view in another window with its page as it is, loading nothing;
   * it closes with that window from then on.
   */
  moveTo: (host: ViewHost) => void;
  /** Closes the page and every window it opened, and takes it off the window. */
  close: () => void;
}

const trackDestroyed = (
  webContents: WebContents,
  kind: "content-view" | "child-window",
  onWebContents: ContentViewOptions["onWebContents"],
  openedAt?: string
) => {
  webContents.once("destroyed", onWebContents(webContents.id, kind, openedAt));
};

/** Shown on whichever comes first, since Wayland can skip `ready-to-show`. */
const showInactiveOnceReady = (window: BrowserWindow) => {
  const show = () => {
    if (!window.isDestroyed() && !window.isVisible()) {
      window.showInactive();
    }
  };

  window.once("ready-to-show", show);
  window.webContents.once("did-finish-load", show);
};

/**
 * A window refused before a page of its own committed would stay open and
 * blank, so it is closed instead; a kept blank pop-up still shows
 * `about:blank` while its first load is redirected.
 */
const guardNavigation = (
  child: BrowserWindow,
  onChildNavigation: ContentViewOptions["onChildNavigation"]
) => {
  const { webContents } = child;
  const refuse = (event: Electron.Event) => {
    event.preventDefault();

    const url = webContents.getURL();

    if (url === "" || url === "about:blank") {
      setImmediate(() => {
        if (!child.isDestroyed()) {
          child.destroy();
        }
      });
    }
  };

  webContents.on("will-navigate", (event) => {
    if (onChildNavigation(event.url) === "deny") {
      refuse(event);
    }
  });
  webContents.on("will-redirect", (event) => {
    if (event.isMainFrame && onChildNavigation(event.url) === "deny") {
      refuse(event);
    }
  });
};

/** Sends each key the page hears to `onKey` first, as a view's keys go. */
const hearKeys = (
  webContents: WebContents,
  onKey: ContentViewOptions["onKey"]
) => {
  webContents.on("before-input-event", (event, input) => {
    if (onKey(input, webContents.id)) {
      event.preventDefault();
    }
  });
};

/**
 * Ctrl with the wheel, which Chromium reports as a zoom only on Windows and
 * Linux, and a pinch, which zooms the page's picture between 100% and 300%
 * and leaves its zoom alone, its limits set again for each document.
 */
const zoomGestures = (
  webContents: WebContents,
  onWheelZoom: ContentViewOptions["onWheelZoom"]
) => {
  if (process.platform !== "darwin") {
    webContents.on("zoom-changed", (_event, direction) => {
      onWheelZoom(direction, webContents.id);
    });
  }

  webContents.on("dom-ready", () => {
    webContents.setVisualZoomLevelLimits(1, 3).catch(() => {
      // The page went before its limits were set.
    });
  });
};

/** Sets the window's page to its factor at each new document it loads. */
const followZoom = (
  webContents: WebContents,
  {
    childZoomFactor,
    onWindowNavigated,
  }: Pick<ContentViewOptions, "childZoomFactor" | "onWindowNavigated">
) => {
  webContents.on("did-navigate", (_event, url) => {
    webContents.setZoomFactor(childZoomFactor(url));
    onWindowNavigated();
  });
};

const pasting = (deprecatedPaste: boolean | undefined) =>
  deprecatedPaste === true ? { enableDeprecatedPaste: true } : {};

// Named for every child, since a child inherits the opener's preferences.
const childPasting = (options: WindowOpenOptions, url: string) => ({
  enableDeprecatedPaste: options.childPastes?.(url) === true,
});

const childIcon = ({ windowIcon }: WindowOpenOptions) =>
  windowIcon === undefined ? {} : { icon: windowIcon };

type WindowOpenOptions = Pick<
  ContentViewOptions,
  | "onWindowOpen"
  | "onChildNavigation"
  | "background"
  | "windowIcon"
  | "onWebContents"
  | "childPreload"
  | "childPastes"
  | "childZoomFactor"
  | "onWindowNavigated"
  | "onWindowKey"
  | "onWheelZoom"
>;

/**
 * Shows a kept blank pop-up as an allowed one is shown, then guards it as
 * one; its first navigation, and that navigation's redirects, included.
 */
const holdBlank = (
  child: BrowserWindow,
  opener: WebContents,
  { hold }: BlankWindowAnswer,
  options: WindowOpenOptions
) => {
  const close = () => {
    if (child.isDestroyed()) {
      return false;
    }

    child.destroy();

    return true;
  };
  const decide = hold(close);

  child.webContents.once("will-navigate", (event) => {
    const answer = decide(event.url);

    if (answer === "allow") {
      guardNavigation(child, options.onChildNavigation);

      if (options.background) {
        child.showInactive();
      } else {
        child.show();
      }

      return;
    }

    event.preventDefault();

    if (answer === "download") {
      opener.downloadURL(event.url);
    }

    setImmediate(close);
  });
};

/** Gives a window the page opened what every window of the view's has. */
const adoptChild = (
  child: BrowserWindow,
  url: string,
  options: WindowOpenOptions,
  children: Set<BrowserWindow>
) => {
  children.add(child);
  child.once("closed", () => children.delete(child));
  trackDestroyed(child.webContents, "child-window", options.onWebContents, url);
  followZoom(child.webContents, options);
  // The application menu's keys reach main from it only on macOS, so
  // every platform hears here those `onWindowKey` takes, and handled ones
  // go no further; the rest go on to the page and, on macOS, the menu.
  hearKeys(child.webContents, options.onWindowKey);
  zoomGestures(child.webContents, options.onWheelZoom);
  // Windows and Linux would give it the app's menu, whose commands act on
  // the main window.
  child.removeMenu();
  routeWindowOpens(child.webContents, options, children);
};

const routeWindowOpens = (
  webContents: WebContents,
  options: WindowOpenOptions,
  children: Set<BrowserWindow>
) => {
  const { onWindowOpen, onChildNavigation, background, childPreload } = options;

  webContents.setWindowOpenHandler(({ url, disposition, features }) => {
    const answer = onWindowOpen(url, { disposition, features });

    if (answer === "download") {
      webContents.downloadURL(url);
    }

    if (typeof answer === "object") {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          show: false,
          ...childIcon(options),
          webPreferences: {
            ...isolatedZoom(options.childZoomFactor(url)),
            ...childPasting(options, url),
          },
        },
        // Made here rather than in `did-create-window`, which Electron skips
        // for it, so the answer that holds it stays with it.
        createWindow: (made) => {
          const child = new BrowserWindow(made);

          adoptChild(child, url, options, children);
          holdBlank(child, webContents, answer, options);

          return child.webContents;
        },
      };
    }

    if (answer !== "allow") {
      return { action: "deny" };
    }

    const preload = childPreload?.(url);

    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        show: !background,
        ...childIcon(options),
        // Merged over what the child inherits, which keeps the sandbox.
        webPreferences: {
          ...(preload !== undefined && { preload }),
          ...isolatedZoom(options.childZoomFactor(url)),
          ...childPasting(options, url),
        },
      },
    };
  });
  webContents.on("did-create-window", (child, { url }) => {
    adoptChild(child, url, options, children);
    guardNavigation(child, onChildNavigation);

    if (background) {
      showInactiveOnceReady(child);
    }
  });
};

export type SessionWindowOptions = Pick<
  ContentViewOptions,
  | "partition"
  | "preload"
  | "childPreload"
  | "childZoomFactor"
  | "onWindowNavigated"
  | "onWindowKey"
  | "onWheelZoom"
  | "onWindowOpen"
  | "onChildNavigation"
  | "background"
  | "windowIcon"
  | "onWebContents"
> & {
  url: string;
  /** Told once it has closed, by the page's own `window.close()` or `close`. */
  onClosed: () => void;
};

export interface SessionWindow {
  /** Closes it and every window it opened. */
  close: () => void;
}

const SESSION_WINDOW_SIZE = { width: 800, height: 600 };

/**
 * A window of its own in a profile's session, opened by Meru rather than a
 * page, for a page that needs no tab: the kind a page's pop-out gets, with no
 * menu, its own pop-ups and navigations answered as a view's windows' are,
 * and `windowIcon` its own icon as theirs. Shown and focused, since the
 * person asked for it, unless the background flags hold it back.
 */
export const openSessionWindow = (
  options: SessionWindowOptions
): SessionWindow => {
  const {
    partition,
    preload,
    background,
    url,
    onWebContents,
    onClosed,
    childZoomFactor,
  } = options;
  const children = new Set<BrowserWindow>();
  const window = new BrowserWindow({
    ...SESSION_WINDOW_SIZE,
    show: !background,
    ...childIcon(options),
    webPreferences: {
      partition,
      ...(preload !== undefined && { preload }),
      ...isolatedZoom(childZoomFactor(url)),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  trackDestroyed(window.webContents, "child-window", onWebContents, url);
  guardNavigation(window, options.onChildNavigation);
  followZoom(window.webContents, options);
  hearKeys(window.webContents, options.onWindowKey);
  zoomGestures(window.webContents, options.onWheelZoom);
  window.removeMenu();

  if (background) {
    showInactiveOnceReady(window);
  }

  routeWindowOpens(window.webContents, options, children);

  const closeChildren = () => {
    for (const child of children) {
      if (!child.isDestroyed()) {
        child.destroy();
      }
    }
  };

  window.once("closed", () => {
    closeChildren();
    onClosed();
  });
  void window.loadURL(url).catch(() => {
    // A failed load shows Chromium's error page in the window.
  });

  return {
    close: () => {
      closeChildren();

      if (!window.isDestroyed()) {
        window.destroy();
      }
    },
  };
};

const reportEvents = (
  webContents: WebContents,
  onEvent: ContentViewOptions["onEvent"]
) => {
  // Not `did-finish-load`: when a page starts a navigation of its own before
  // its load finishes, as Gmail served by its service worker does, and that
  // navigation is aborted, the page shows but `did-finish-load` never fires.
  let failed = false;

  webContents.on("did-start-loading", () => {
    failed = false;
    onEvent({ kind: "load-started" });
  });
  webContents.on("did-fail-load", (_event, code, name, url, isMainFrame) => {
    if (isMainFrame && code !== ERR_ABORTED) {
      failed = true;
      onEvent({ kind: "failed-to-load", code, name, url });
    }
  });
  webContents.on("did-stop-loading", () => {
    if (!failed) {
      onEvent({ kind: "loaded" });
    }

    onEvent({ kind: "load-stopped" });
  });
  webContents.on("render-process-gone", (_event, { reason }) =>
    onEvent({ kind: "crashed", reason })
  );
  webContents.on("did-navigate", (_event, url) =>
    onEvent({ kind: "navigated", url, inPage: false })
  );
  webContents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (isMainFrame) {
      onEvent({ kind: "navigated", url, inPage: true });
    }
  });
  webContents.on("page-title-updated", (_event, title) =>
    onEvent({ kind: "titled", title })
  );
};

const guardFrames = (
  webContents: WebContents,
  { onFrameNavigation }: ContentViewOptions
) => {
  if (!onFrameNavigation) {
    return;
  }

  const guard =
    (redirect: boolean) =>
    (
      event: Electron.Event<{
        isMainFrame: boolean;
        frame: Electron.WebFrameMain | null;
        initiator?: Electron.WebFrameMain | null;
        url: string;
      }>
    ) => {
      const { isMainFrame, frame, initiator, url } = event;

      if (
        !isMainFrame &&
        frame &&
        onFrameNavigation({
          name: frame.name,
          frameId: frame.frameTreeNodeId,
          url,
          byFrame: initiator?.frameTreeNodeId === frame.frameTreeNodeId,
          redirect,
        }) === "deny"
      ) {
        event.preventDefault();
      }
    };

  webContents.on("will-frame-navigate", guard(false));
  webContents.on("will-redirect", guard(true));
};

const redirectMainFrame = (
  webContents: WebContents,
  { onMainFrameRedirect }: ContentViewOptions
) => {
  if (!onMainFrameRedirect) {
    return;
  }

  webContents.on("will-redirect", (event) => {
    const answer = event.isMainFrame
      ? onMainFrameRedirect(event.url)
      : undefined;

    if (answer !== undefined) {
      event.preventDefault();
      webContents.loadURL(answer).catch(() => {
        // `did-fail-load` reports a failure to the view's events.
      });
    }
  });
};

/**
 * A sandboxed, context-isolated view for a page Meru does not own, attached to
 * `window`.
 */
export const addContentView = (
  window: BaseWindow,
  options: ContentViewOptions
): ContentView => {
  const { partition, preload, backgroundThrottling, onWebContents } = options;
  const children = new Set<BrowserWindow>();
  const view = new WebContentsView({
    webPreferences: {
      partition,
      ...(preload !== undefined && { preload }),
      ...isolatedZoom(options.zoomFactor),
      ...pasting(options.deprecatedPaste),
      backgroundThrottling,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const { webContents } = view;

  if (options.muted) {
    // Held by the web contents, so across every navigation and reload.
    webContents.setAudioMuted(true);
  }

  trackDestroyed(webContents, "content-view", onWebContents);
  hearKeys(webContents, options.onKey);
  zoomGestures(webContents, options.onWheelZoom);
  webContents.on("focus", options.onFocus);
  webContents.on("input-event", (_event, input) => {
    if (input.type === "mouseDown" || input.type === "gestureTapDown") {
      options.onPointerDown();
    }
  });
  webContents.on("found-in-page", (_event, result) => {
    options.onFound({
      requestId: result.requestId,
      ordinal: result.activeMatchOrdinal,
      matches: result.matches,
    });
  });
  reportEvents(webContents, options.onEvent);
  webContents.on("will-prevent-unload", (event) => {
    if (options.letsUnload?.()) {
      event.preventDefault();
    }
  });
  routeWindowOpens(webContents, options, children);
  guardFrames(webContents, options);
  redirectMainFrame(webContents, options);
  window.contentView.addChildView(view);

  let owner = window;

  const close = () => {
    owner.off("closed", close);

    for (const child of children) {
      if (!child.isDestroyed()) {
        child.destroy();
      }
    }

    if (!owner.isDestroyed()) {
      owner.contentView.removeChildView(view);
    }

    if (!webContents.isDestroyed()) {
      webContents.close();
    }
  };

  // Closing a window leaves the views in it alive.
  owner.once("closed", close);

  return {
    setBounds: (bounds) => view.setBounds(bounds),
    setBorderRadius: (radius) => view.setBorderRadius(radius),
    loadURL: (url) => webContents.loadURL(url),
    reload: () => webContents.reload(),
    goBack: () => {
      if (webContents.navigationHistory.canGoBack()) {
        webContents.navigationHistory.goBack();
      }
    },
    goForward: () => {
      if (webContents.navigationHistory.canGoForward()) {
        webContents.navigationHistory.goForward();
      }
    },
    stop: () => webContents.stop(),
    navigation: () => ({
      canGoBack: webContents.navigationHistory.canGoBack(),
      canGoForward: webContents.navigationHistory.canGoForward(),
      loading: webContents.isLoading(),
    }),
    url: () => webContents.getURL(),
    audible: () => webContents.isCurrentlyAudible(),
    evaluate: (expression) => webContents.executeJavaScript(expression),
    setVisible: (visible) => view.setVisible(visible),
    setBackgroundThrottling: (throttled) => {
      webContents.setBackgroundThrottling(throttled);
    },
    focus: () => webContents.focus(),
    findInPage: (term, { findNext, forward }) =>
      webContents.findInPage(term, { findNext, forward }),
    stopFindInPage: (keepSelection) => {
      webContents.stopFindInPage(
        keepSelection ? "keepSelection" : "clearSelection"
      );
    },
    setZoomFactor: (factor) => {
      webContents.setZoomFactor(factor);
    },
    moveTo: (host) => {
      const next = hostWindow(host);

      if (!next || next === owner) {
        return;
      }

      owner.off("closed", close);

      if (!owner.isDestroyed()) {
        owner.contentView.removeChildView(view);
      }

      owner = next;
      owner.contentView.addChildView(view);
      owner.once("closed", close);
    },
    close,
  };
};
