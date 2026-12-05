import {
  AUTO_DARK_ROOT,
  popOutAutoDarkStylesheet,
} from "#core/gmail-stylesheets.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import { tabKey } from "#core/tabs.ts";
import type { TabKey } from "#core/tabs.ts";
import type { PageDebuggers, PageEvent } from "#platform/page-debugger.ts";

import type { SenderIdentity } from "./senders.ts";

export const AUTO_DARK_COMMAND = "Emulation.setAutoDarkModeOverride";

export const EMULATED_MEDIA_COMMAND = "Emulation.setEmulatedMedia";

/**
 * Chromium keeps an element marked `color-scheme: only light` out of auto
 * dark only while the page prefers dark, so the page is told it does,
 * whatever Meru's theme or the system says. A detach drops it with the
 * override.
 */
export const PREFERS_DARK = {
  features: [{ name: "prefers-color-scheme", value: "dark" }],
};

export interface DarkEmailsDeps {
  debuggers: PageDebuggers;
  /** Gmail's origin, or the suite's stand-in's. */
  gmailOrigin: string;
  /** Whether the tab is Gmail's. */
  isGmailTab: (key: TabKey) => boolean;
  /** `extendDarkTheme` as the layer's gate reads it, so off on the free version. */
  on: () => boolean;
  log: Log;
}

/** One insert of main's sheet, whose key comes back later. */
interface Sheet {
  key?: string;
}

interface Page {
  key: TabKey;
  /** A window the tab opened, whose page no layer reaches. */
  window: boolean;
  stop: () => void;
  attached: boolean;
  /** Whether the document last committed is one to darken. */
  committed: boolean;
  /**
   * Whether a navigation off Gmail's origin is on its way: from its start
   * until a document off Gmail commits or the page fails or stops loading. A
   * Gmail document committing meanwhile is an older navigation's.
   */
  heading: boolean;
  /** The sheet the document holds or is being given, none before. */
  sheet: Sheet | undefined;
}

/**
 * Chromium's auto dark for the mail in Gmail's pages: the debugger of each
 * page of a Gmail tab, and of each compose or conversation window it opens,
 * turns it on while the switch is on and the tab's page last said Gmail is
 * Dark, and a stylesheet at each document keeps Gmail's own page out, so only
 * what the layer, or a window's own sheet, opts in is darkened. Chromium keeps
 * the override across the web contents' reloads and processes, so it is sent
 * once an attach. The debugger is let go before a page leaves Gmail's origin,
 * so sign-in never has one, nor does an error page, and a window is decided as
 * it loads a document or the switch changes, never as the tab's theme does.
 */
export const createDarkEmails = ({
  debuggers,
  gmailOrigin,
  isGmailTab,
  on,
  log,
}: DarkEmailsDeps) => {
  const pages = new Map<number, Page>();
  /** What each Gmail tab's page last said of Gmail's theme. */
  const dark = new Map<string, boolean>();

  const parse = (url: string) => {
    const parsed = URL.parse(url);

    return parsed?.origin === gmailOrigin ? parsed : undefined;
  };

  /**
   * Gmail's page, or a window of its compose or a conversation. Its print
   * view, "View entire message" (each a `view`) and an attachment's window
   * stay as Gmail draws them.
   */
  const darkens = (page: Page, url: string) => {
    const parsed = parse(url);

    return (
      parsed !== undefined &&
      (!page.window ||
        (!parsed.searchParams.has("view") && !parsed.hash.includes("attid")))
    );
  };

  const wanted = (page: Page) =>
    on() && isGmailTab(page.key) && dark.get(tabKey(page.key)) === true;

  /** A sheet or a page gone with its document needs no removing. */
  const remove = async (webContentsId: number, css: string) => {
    try {
      await debuggers.removeInsertedCSS(webContentsId, css);
    } catch {
      // Gone with its document.
    }
  };

  /** Logs what failed while the page is still followed, never once it is gone. */
  const failed = (
    name: "dark-emails-sheet-failed" | "dark-emails-override-failed",
    webContentsId: number,
    page: Page,
    error: unknown
  ) => {
    if (pages.get(webContentsId) === page) {
      log(name, { webContents: webContentsId, code: scrub.code(error) });
    }
  };

  /** A sheet let go of before its key came back is removed as it comes. */
  const insert = async (webContentsId: number, page: Page) => {
    const sheet: Sheet = {};
    let key: string;

    page.sheet = sheet;

    try {
      key = await debuggers.insertCSS(
        webContentsId,
        page.window ? popOutAutoDarkStylesheet() : AUTO_DARK_ROOT
      );
    } catch (error) {
      failed("dark-emails-sheet-failed", webContentsId, page, error);

      return;
    }

    if (page.sheet === sheet && pages.get(webContentsId) === page) {
      sheet.key = key;
    } else {
      await remove(webContentsId, key);
    }
  };

  const override = async (webContentsId: number, page: Page) => {
    try {
      await debuggers.sendCommand(webContentsId, AUTO_DARK_COMMAND, {
        enabled: true,
      });
      await debuggers.sendCommand(
        webContentsId,
        EMULATED_MEDIA_COMMAND,
        PREFERS_DARK
      );
    } catch (error) {
      failed("dark-emails-override-failed", webContentsId, page, error);
    }
  };

  const darken = (webContentsId: number, page: Page) => {
    if (!page.attached) {
      try {
        debuggers.attach(webContentsId);
      } catch (error) {
        // Left as the layer alone draws it, until its next document.
        log("dark-emails-attach-failed", {
          webContents: webContentsId,
          code: scrub.code(error),
        });

        return;
      }

      page.attached = true;
      void override(webContentsId, page);
    }

    if (!page.sheet) {
      void insert(webContentsId, page);
    }
  };

  const undarken = (webContentsId: number, page: Page) => {
    if (!page.attached) {
      return;
    }

    page.attached = false;
    debuggers.detach(webContentsId);

    const key = page.sheet?.key;

    page.sheet = undefined;

    if (key !== undefined) {
      void remove(webContentsId, key);
    }
  };

  const settle = (webContentsId: number, page: Page) => {
    if (page.committed && !page.heading && wanted(page)) {
      darken(webContentsId, page);
    } else {
      undarken(webContentsId, page);
    }
  };

  const heard = (webContentsId: number, event: PageEvent) => {
    const page = pages.get(webContentsId);

    if (!page) {
      return;
    }

    if (event.kind === "navigated") {
      // A new document holds no sheet of ours.
      page.sheet = undefined;
      page.committed = darkens(page, event.url);

      if (!parse(event.url)) {
        page.heading = false;
      }

      settle(webContentsId, page);
    } else if (event.kind === "leaving") {
      page.heading = !parse(event.url);

      if (page.heading) {
        undarken(webContentsId, page);
      }
    } else if (event.kind === "failed") {
      // Its error page commits with no "navigated", even on Gmail's origin.
      page.committed = false;
      page.heading = false;
      undarken(webContentsId, page);
    } else if (event.kind === "stopped") {
      // A navigation off Gmail that never committed, such as a download.
      page.heading = false;
      settle(webContentsId, page);
    } else if (page.attached) {
      page.attached = false;
      log("dark-emails-detached", {
        webContents: webContentsId,
        reason: scrub.token(event.reason),
      });
    }
  };

  return {
    /** Starts following a page of a tab or a window it opened as it registers. */
    track: (webContentsId: number, identity: SenderIdentity) => {
      if (
        identity.role !== "content-view" &&
        identity.role !== "child-window"
      ) {
        return;
      }

      const stop = debuggers.watch(webContentsId, (event) => {
        heard(webContentsId, event);
      });

      if (stop) {
        pages.set(webContentsId, {
          key: { profileId: identity.profileId, tabId: identity.tabId },
          window: identity.role === "child-window",
          stop,
          attached: false,
          committed: false,
          heading: false,
          sheet: undefined,
        });
      }
    },
    /** Forgets a page whose web contents is gone, and its debugger with it. */
    forget: (webContentsId: number) => {
      const page = pages.get(webContentsId);

      if (!page) {
        return;
      }

      pages.delete(webContentsId);
      page.stop();

      if (!page.window) {
        dark.delete(tabKey(page.key));
      }
    },
    /** What a Gmail tab's page said of Gmail's theme, which its own page follows now. */
    gmailDark: (key: TabKey, isDark: boolean) => {
      dark.set(tabKey(key), isDark);

      for (const [webContentsId, page] of pages) {
        if (!page.window && tabKey(page.key) === tabKey(key)) {
          settle(webContentsId, page);
        }
      }
    },
    /** Follows the switch, in every page and window. */
    follow: () => {
      for (const [webContentsId, page] of pages) {
        settle(webContentsId, page);
      }
    },
  };
};

export type DarkEmails = ReturnType<typeof createDarkEmails>;
