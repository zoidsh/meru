import { t } from "@lingui/core/macro";

import { isSentNotice } from "#contract/gmail-channels.ts";
import type { SentNotice } from "#contract/gmail-channels.ts";
import {
  GMAIL_CHANNELS,
  GMAIL_HEALTH_SCHEMA,
  GMAIL_UNREAD_COUNT_SCHEMA,
} from "#contract/gmail.ts";
import type {
  GmailFeatures,
  GmailHealth,
  GmailSetup,
} from "#contract/gmail.ts";
import { clippedLink } from "#core/clipped-messages.ts";
import { opensCompose } from "#core/compose-window.ts";
import { isGmailHash } from "#core/gmail-hash.ts";
import { pageHooks } from "#core/gmail-hooks.ts";
import { gmailStylesheets } from "#core/gmail-stylesheets.ts";
import { HOOK_NAMES } from "#core/gmail-views.ts";
import type { HookName } from "#core/gmail-views.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import { SENDER_DOMAINS_MAX, isSenderDomain } from "#core/sender-icons.ts";
import { tabKey } from "#core/tabs.ts";
import type { TabKey } from "#core/tabs.ts";
import type { Ipc, IpcSender } from "#platform/ipc.ts";

import { senderFields } from "./senders.ts";
import type { SenderRegistry } from "./senders.ts";

export interface GmailPageDeps {
  ipc: Pick<Ipc, "on" | "send">;
  senders: Pick<SenderRegistry, "identify" | "onDropped">;
  /** Whether the tab is Gmail's, whose view alone gets Gmail's preload. */
  isGmailTab: (key: TabKey) => boolean;
  /** Gmail's origin, or the suite's stand-in's. */
  gmailOrigin: string;
  /** The switches as the settings have them now. */
  features: () => GmailFeatures;
  /** The person's own CSS for the page as it is now, empty for none. */
  userStyles: () => Promise<string>;
  /** The profile's label colors as a stylesheet as they are now, empty for none. */
  labelColors: (profileId: string) => string;
  /** The icons of the senders' domains, while the setting has them on. */
  senderIcons: {
    on: () => boolean;
    /** The stylesheet of the icons known now for `domains`, empty for none. */
    stylesheet: (domains: readonly string[]) => string;
  };
  /** Whether the compose window of its own watches for Gmail's sent notice now. */
  watchSent: (webContentsId: number) => boolean;
  /**
   * Opens a link clicked in a clipped message's frame in the default
   * browser, asking first as a link in a message does.
   */
  openLink: (url: string) => Promise<void>;
  /** Told of each sent notice a watching window's page reports. */
  onSent?: (webContentsId: number, notice: SentNotice) => void;
  /**
   * Told as each document of a compose window's page shakes hands on
   * Gmail's origin, before it is told whether to watch.
   */
  onComposeDocument?: (webContentsId: number) => void;
  /** Told of each word of the tab's page on whether Gmail's theme is Dark. */
  onGmailDark?: (key: TabKey, dark: boolean) => void;
  /** Told of each report that differs from the tab's last. */
  onHealth?: (key: TabKey, health: GmailHealth) => void;
  /** Told of each text of Gmail's count beside Inbox the tab's page reports. */
  onUnreadCount?: (webContentsId: number, key: TabKey, text: string) => void;
  /**
   * Told of each word of the tab's page on whether Gmail shows its
   * out-of-office banner, and `false` as main forgets a page that said so.
   */
  onOutOfOffice?: (webContentsId: number, key: TabKey, on: boolean) => void;
  /** Told of each message refused, by the sender's origin alone. */
  onRefused?: (origin: string | undefined) => void;
  log: Log;
}

/**
 * Hooks whose presence says something of the person: the unread count is
 * absent exactly while nothing is unread, the out-of-office banner while no
 * reply is on.
 */
const UNLOGGED_ABSENT: ReadonlySet<HookName> = new Set([
  "unreadCount",
  "outOfOffice",
]);

/** The hooks a report gives `status`, as the log may name them. */
const hooksThat = (health: GmailHealth, status: "broken" | "absent") =>
  HOOK_NAMES.filter(
    (name) =>
      health.hooks[name] === status &&
      !(status === "absent" && UNLOGGED_ABSENT.has(name))
  );

/**
 * Serves Gmail's page contract: the switches, to a page that shakes hands and
 * again on every change, and its health reports, each only from the main
 * frame of a Gmail tab's view on Gmail's origin. What the page says is a hint
 * for the log, never something main acts on, but for its count beside Inbox,
 * which can change only its own profile's count shown, and only to a number
 * it parsed, and only under First section only. A window of a profile's
 * session, Gmail's pop-out or one Meru opened, gets none of that: only, while
 * the setting holds it, the word to watch for Gmail's sent notice, whose
 * reports are heard from such a window alone.
 */
export const serveGmailContract = ({
  ipc,
  senders,
  isGmailTab,
  gmailOrigin,
  features,
  userStyles,
  labelColors,
  senderIcons,
  watchSent,
  openLink,
  onSent,
  onComposeDocument,
  onGmailDark,
  onHealth,
  onUnreadCount,
  onOutOfOffice,
  onRefused,
  log,
}: GmailPageDeps) => {
  /** The same for every page, so built once. */
  const setup: GmailSetup = {
    stylesheets: gmailStylesheets(),
    hooks: pageHooks(),
  };
  /** Each page that shook hands, by webContents, with its tab. */
  const pages = new Map<number, TabKey>();
  /** The last report heard from each, as it was logged. */
  const reports = new Map<number, string>();
  /** The label colors each page's document holds, as last sent. */
  const colored = new Map<number, string>();
  /**
   * The sender domains each page's document reported, latest first, so a
   * row from a domain it showed before gets its icon at once.
   */
  const domains = new Map<number, string[]>();
  /** The sender icons' stylesheet each page's document holds, as last sent. */
  const iconSheets = new Map<number, string>();
  /**
   * Each compose window that shook hands on Gmail's origin, by webContents,
   * with whether it was last told to watch.
   */
  const windows = new Map<number, boolean>();
  /**
   * Each page that reported its health since it shook hands, which the
   * preload does only once Gmail shows one of its views.
   */
  const ready = new Set<number>();
  const readyListeners = new Set<() => void>();

  const setReady = (webContentsId: number, isReady: boolean) => {
    if (ready.has(webContentsId) === isReady) {
      return;
    }

    if (isReady) {
      ready.add(webContentsId);
    } else {
      ready.delete(webContentsId);
    }

    for (const listener of readyListeners) {
      listener();
    }
  };

  const gmailTabOf = (webContentsId: number): TabKey | undefined => {
    const identity = senders.identify(webContentsId);

    if (identity?.role !== "content-view") {
      return undefined;
    }

    const key = { profileId: identity.profileId, tabId: identity.tabId };

    return isGmailTab(key) ? key : undefined;
  };

  const accepted = (sender: IpcSender) =>
    sender.isMainFrame && sender.origin === gmailOrigin
      ? gmailTabOf(sender.webContentsId)
      : undefined;

  const isWindow = (webContentsId: number) =>
    senders.identify(webContentsId)?.role === "child-window";

  /**
   * A window opened for writing an email, by the URL it was opened for: a
   * window of a conversation is no compose window, whatever it sends.
   */
  const isComposeWindow = (webContentsId: number) => {
    const identity = senders.identify(webContentsId);

    return (
      identity?.role === "child-window" &&
      identity.openedAt !== undefined &&
      opensCompose(identity.openedAt)
    );
  };

  const onGmail = (sender: IpcSender) =>
    sender.isMainFrame && sender.origin === gmailOrigin;

  const forget = (webContentsId: number) => {
    const key = pages.get(webContentsId);

    // A page on sign-in, gone or elsewhere shows no banner.
    if (key) {
      onOutOfOffice?.(webContentsId, key, false);
    }

    pages.delete(webContentsId);
    reports.delete(webContentsId);
    colored.delete(webContentsId);
    domains.delete(webContentsId);
    iconSheets.delete(webContentsId);
    windows.delete(webContentsId);
    setReady(webContentsId, false);
  };

  senders.onDropped(forget);

  const refuse = (
    sender: IpcSender,
    what:
      | "handshake"
      | "health-report"
      | "unread-count"
      | "theme"
      | "out-of-office"
      | "sent-notice"
      | "sender-domains"
      | "clipped-link"
  ) => {
    log("gmail-message-refused", { message: what, ...senderFields(sender) });
    onRefused?.(sender.origin);
  };

  const send = (webContentsId: number) => {
    ipc.send(webContentsId, GMAIL_CHANNELS.features, features(), {
      mainFrameOrigin: gmailOrigin,
    });
  };

  /**
   * Read afresh for each document, so a change to the file shows on the next
   * load. A later document of the same page that shook hands meanwhile gets
   * them again, in place of these.
   */
  const sendUserStyles = async (webContentsId: number) => {
    let css: string;

    try {
      css = await userStyles();
    } catch {
      log("user-styles-read-failed");

      return;
    }

    if (pages.has(webContentsId) && gmailTabOf(webContentsId)) {
      ipc.send(webContentsId, GMAIL_CHANNELS.userStyles, css, {
        mainFrameOrigin: gmailOrigin,
      });
    }
  };

  /** Sends the profile's label colors, unless the page holds them already. */
  const sendLabelColors = (webContentsId: number, profileId: string) => {
    const css = labelColors(profileId);

    if ((colored.get(webContentsId) ?? "") === css) {
      return;
    }

    colored.set(webContentsId, css);
    ipc.send(webContentsId, GMAIL_CHANNELS.labelColors, css, {
      mainFrameOrigin: gmailOrigin,
    });
  };

  /**
   * Sends the icons main has for the page's domains, or none while the
   * setting is off, unless the page holds that stylesheet already.
   */
  const sendSenderIcons = (webContentsId: number) => {
    if (!senderIcons.on()) {
      domains.delete(webContentsId);
    }

    const css = senderIcons.on()
      ? senderIcons.stylesheet(domains.get(webContentsId) ?? [])
      : "";

    if ((iconSheets.get(webContentsId) ?? "") === css) {
      return;
    }

    iconSheets.set(webContentsId, css);
    ipc.send(webContentsId, GMAIL_CHANNELS.senderIcons, css, {
      mainFrameOrigin: gmailOrigin,
    });
  };

  /**
   * Sends a new document the setup, which it needs before anything else,
   * in Meru's language as it is now.
   */
  const sendSetup = (webContentsId: number) => {
    const message: GmailSetup = {
      ...setup,
      clippedTitle: t({
        message: "Entire message",
        comment:
          "Accessible name of the frame that shows a long email in full in place of Gmail's clipped one; read by screen readers, never shown",
      }),
    };

    ipc.send(webContentsId, GMAIL_CHANNELS.setup, message, {
      mainFrameOrigin: gmailOrigin,
    });
  };

  /** Tells the window to watch or stop, unless that is what it does. */
  const sendWatch = (webContentsId: number) => {
    const watch = watchSent(webContentsId);

    if (windows.get(webContentsId) !== watch) {
      windows.set(webContentsId, watch);
      ipc.send(webContentsId, GMAIL_CHANNELS.watchSent, watch, {
        mainFrameOrigin: gmailOrigin,
      });
    }
  };

  /**
   * A compose window's page on Gmail's origin is told to watch only while
   * the setting holds it; one elsewhere, as sign-in, and any other window,
   * as a conversation's, is ordinary and forgotten.
   */
  const windowSync = (sender: IpcSender) => {
    if (!onGmail(sender)) {
      forget(sender.webContentsId);

      if (!sender.isMainFrame) {
        refuse(sender, "handshake");
      }

      return;
    }

    if (!isComposeWindow(sender.webContentsId)) {
      forget(sender.webContentsId);

      return;
    }

    onComposeDocument?.(sender.webContentsId);
    // A new document watches nothing until told.
    windows.set(sender.webContentsId, false);
    sendSetup(sender.webContentsId);
    sendWatch(sender.webContentsId);
  };

  ipc.on(GMAIL_CHANNELS.sync, (sender) => {
    if (isWindow(sender.webContentsId)) {
      windowSync(sender);

      return;
    }

    const key = accepted(sender);

    if (!key) {
      // The view's next document shakes hands too, so one that left Gmail
      // stops hearing its switches here.
      if (!sender.isMainFrame) {
        refuse(sender, "handshake");

        return;
      }

      forget(sender.webContentsId);

      // A Gmail tab passes through sign-in, single sign-on and error pages on
      // other origins, which is no attack and no news.
      if (!gmailTabOf(sender.webContentsId)) {
        refuse(sender, "handshake");
      }

      return;
    }

    pages.set(sender.webContentsId, key);
    reports.delete(sender.webContentsId);
    // A new document is not ready until its own first report.
    setReady(sender.webContentsId, false);
    // A new document holds none.
    colored.delete(sender.webContentsId);
    domains.delete(sender.webContentsId);
    iconSheets.delete(sender.webContentsId);
    // The page acts on no switches before its setup, so this goes first.
    sendSetup(sender.webContentsId);
    send(sender.webContentsId);
    sendLabelColors(sender.webContentsId, key.profileId);
    void sendUserStyles(sender.webContentsId);
  });

  ipc.on(GMAIL_CHANNELS.health, (sender, payload) => {
    const key = accepted(sender);

    if (!key || !pages.has(sender.webContentsId)) {
      refuse(sender, "health-report");

      return;
    }

    const health = GMAIL_HEALTH_SCHEMA.safeParse(payload);

    if (!health.success) {
      // What the page sent may quote the page, so none of it is logged.
      log("gmail-message-refused", {
        message: "health-report",
        reason: "malformed",
      });

      return;
    }

    setReady(sender.webContentsId, true);

    const views = health.data.views.join("+") || "none";
    const broken = hooksThat(health.data, "broken");
    const absent = hooksThat(health.data, "absent");
    const line = `${tabKey(key)} ${views} ${broken.join("+")} ${absent.join("+")} ${health.data.theme ?? ""}`;

    if (reports.get(sender.webContentsId) === line) {
      return;
    }

    reports.set(sender.webContentsId, line);
    log("gmail-hooks-checked", {
      tab: scrub.tab(key),
      views: scrub.token(views),
      broken: broken.length === 0 ? undefined : scrub.tokens(broken),
      absent: absent.length === 0 ? undefined : scrub.tokens(absent),
      theme: health.data.theme,
      ms: health.data.ms,
    });
    onHealth?.(key, health.data);
  });

  ipc.on(GMAIL_CHANNELS.unreadCount, (sender, payload) => {
    const key = accepted(sender);

    if (!key || !pages.has(sender.webContentsId)) {
      refuse(sender, "unread-count");

      return;
    }

    const text = GMAIL_UNREAD_COUNT_SCHEMA.safeParse(payload);

    if (!text.success) {
      log("gmail-message-refused", {
        message: "unread-count",
        reason: "malformed",
      });

      return;
    }

    onUnreadCount?.(sender.webContentsId, key, text.data);
  });

  ipc.on(GMAIL_CHANNELS.dark, (sender, payload) => {
    const key = accepted(sender);

    if (!key || !pages.has(sender.webContentsId)) {
      refuse(sender, "theme");

      return;
    }

    if (typeof payload !== "boolean") {
      log("gmail-message-refused", { message: "theme", reason: "malformed" });

      return;
    }

    onGmailDark?.(key, payload);
  });

  ipc.on(GMAIL_CHANNELS.outOfOffice, (sender, payload) => {
    const key = accepted(sender);

    if (!key || !pages.has(sender.webContentsId)) {
      refuse(sender, "out-of-office");

      return;
    }

    if (typeof payload !== "boolean") {
      log("gmail-message-refused", {
        message: "out-of-office",
        reason: "malformed",
      });

      return;
    }

    onOutOfOffice?.(sender.webContentsId, key, payload);
  });

  ipc.on(GMAIL_CHANNELS.senderDomains, (sender, payload) => {
    if (!accepted(sender) || !pages.has(sender.webContentsId)) {
      refuse(sender, "sender-domains");

      return;
    }

    // A page told the setting went off may still report once.
    if (!senderIcons.on()) {
      return;
    }

    if (
      !Array.isArray(payload) ||
      payload.length > SENDER_DOMAINS_MAX ||
      !payload.every(isSenderDomain)
    ) {
      // Never what it held, which names senders.
      log("gmail-message-refused", {
        message: "sender-domains",
        reason: "malformed",
      });

      return;
    }

    const before = domains.get(sender.webContentsId) ?? [];

    domains.set(
      sender.webContentsId,
      [
        ...new Set([
          ...payload,
          ...before.filter((domain) => !payload.includes(domain)),
        ]),
      ].slice(0, SENDER_DOMAINS_MAX)
    );
    sendSenderIcons(sender.webContentsId);
  });

  const openClippedLink = async (url: string) => {
    try {
      await openLink(url);
    } catch (error) {
      log("system-browser-open-failed", { code: scrub.code(error) });
    }
  };

  ipc.on(GMAIL_CHANNELS.clippedLink, (sender, payload) => {
    if (!accepted(sender) || !pages.has(sender.webContentsId)) {
      refuse(sender, "clipped-link");

      return;
    }

    // A page told the setting went off may still send once.
    if (!features().loadClippedMessages) {
      return;
    }

    const url = clippedLink(payload);

    if (url === undefined) {
      // Never what it held, which a sender wrote.
      log("gmail-message-refused", {
        message: "clipped-link",
        reason: "malformed",
      });

      return;
    }

    // Never routed as a window open: a sender's link to a Google app,
    // Gmail's compose or Add another account would otherwise open a tab, a
    // window or a profile on one click.
    void openClippedLink(url);
  });

  ipc.on(GMAIL_CHANNELS.sent, (sender, payload) => {
    if (
      !onGmail(sender) ||
      !windows.has(sender.webContentsId) ||
      !isWindow(sender.webContentsId)
    ) {
      refuse(sender, "sent-notice");

      return;
    }

    if (!isSentNotice(payload)) {
      log("gmail-message-refused", {
        message: "sent-notice",
        reason: "malformed",
      });

      return;
    }

    onSent?.(sender.webContentsId, payload);
  });

  return {
    /**
     * Tells a window that shook hands to press Gmail's Undo on its send,
     * while its main frame is still on Gmail's origin.
     */
    undo: (webContentsId: number) => {
      if (windows.has(webContentsId) && isComposeWindow(webContentsId)) {
        ipc.send(webContentsId, GMAIL_CHANNELS.undoSent, undefined, {
          mainFrameOrigin: gmailOrigin,
        });
      }
    },
    /** Tells each compose window that shook hands whether to watch now. */
    pushWatch: () => {
      for (const webContentsId of windows.keys()) {
        if (isComposeWindow(webContentsId)) {
          sendWatch(webContentsId);
        } else {
          forget(webContentsId);
        }
      }
    },
    /**
     * Tells each page of the profile that shook hands, while its main frame
     * is still on Gmail's origin, to catch up.
     */
    catchUp: (profileId: string) => {
      for (const [webContentsId, key] of pages) {
        if (key.profileId !== profileId) {
          continue;
        }

        if (gmailTabOf(webContentsId)) {
          ipc.send(webContentsId, GMAIL_CHANNELS.catchUp, undefined, {
            mainFrameOrigin: gmailOrigin,
          });
        } else {
          forget(webContentsId);
        }
      }
    },
    /**
     * Sends the profile's Gmail page to `hash`, while its main frame is
     * still on Gmail's origin; false when no page of the profile took it,
     * having not shaken hands or left Gmail since (for sign-in, say), so the
     * caller loads Gmail instead.
     */
    navigate: (profileId: string, hash: string) => {
      let sent = false;

      if (!isGmailHash(hash)) {
        return sent;
      }

      for (const [webContentsId, key] of pages) {
        if (key.profileId !== profileId) {
          continue;
        }

        if (gmailTabOf(webContentsId)) {
          sent =
            ipc.send(webContentsId, GMAIL_CHANNELS.navigate, hash, {
              mainFrameOrigin: gmailOrigin,
            }) || sent;
        } else {
          forget(webContentsId);
        }
      }

      return sent;
    },
    /**
     * Asks the profile's Gmail page, while its main frame is still on
     * Gmail's origin, to open a new email in Gmail's compose pop-out; a page
     * with no Compose button does nothing.
     */
    composeWindow: (profileId: string) => {
      for (const [webContentsId, key] of pages) {
        if (key.profileId !== profileId) {
          continue;
        }

        if (gmailTabOf(webContentsId)) {
          ipc.send(webContentsId, GMAIL_CHANNELS.composeWindow, undefined, {
            mainFrameOrigin: gmailOrigin,
          });
        } else {
          forget(webContentsId);
        }
      }
    },
    /**
     * Whether the profile's Gmail page reported its health since it last
     * shook hands, so Gmail's interface, its Compose button among it, is up.
     */
    isReady: (profileId: string) =>
      [...ready].some(
        (webContentsId) => pages.get(webContentsId)?.profileId === profileId
      ),
    /**
     * The tab's page failed to load or its renderer went: it is not ready
     * until a new document shakes hands and reports.
     */
    pageGone: (key: TabKey) => {
      for (const [webContentsId, page] of pages) {
        if (tabKey(page) === tabKey(key)) {
          setReady(webContentsId, false);
        }
      }
    },
    /** Called each time a page becomes ready or stops being so. */
    onReadyChange: (listener: () => void) => {
      readyListeners.add(listener);
    },
    /**
     * Sends each page that shook hands its profile's label colors, where they
     * differ from what it holds: for a change of the list or of the license.
     */
    pushLabelColors: () => {
      for (const [webContentsId, key] of pages) {
        if (gmailTabOf(webContentsId)) {
          sendLabelColors(webContentsId, key.profileId);
        } else {
          forget(webContentsId);
        }
      }
    },
    /**
     * Sends each page that shook hands the icons main has now for its
     * domains, or none while the setting is off, where they differ from what
     * it holds: as icons arrive, and as the setting or the license changes.
     */
    pushSenderIcons: () => {
      for (const webContentsId of pages.keys()) {
        if (gmailTabOf(webContentsId)) {
          sendSenderIcons(webContentsId);
        } else {
          forget(webContentsId);
        }
      }
    },
    /** Sends the switches as they are now to every page that shook hands. */
    push: () => {
      for (const webContentsId of pages.keys()) {
        if (gmailTabOf(webContentsId)) {
          send(webContentsId);
        } else {
          forget(webContentsId);
        }
      }
    },
  };
};
