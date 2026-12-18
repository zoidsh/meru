import { noop } from "es-toolkit";

import type { App } from "#core/apps.ts";
import { senderIconsStylesheet } from "#core/gmail-stylesheets.ts";
import { GMAIL_FEATURES, gmailFeatures } from "#core/gmail-views.ts";
import { profileLabelColorsStylesheet } from "#core/label-colors.ts";
import type { Log } from "#core/log.ts";
import { appHome, gmailOwnWindow, profilePartition } from "#core/state.ts";
import { findTab } from "#core/tabs.ts";
import type { TabKey } from "#core/tabs.ts";
import type { createAppLifecycle } from "#platform/app.ts";
import type { PlainWindow } from "#platform/base-window.ts";
import { createIpc } from "#platform/ipc.ts";
import type { createPower } from "#platform/power.ts";
import { createSentWindows } from "#platform/sent-windows.ts";
import type { createSessions } from "#platform/sessions.ts";
import type { SystemBrowser } from "#platform/system-browser.ts";
import { createTextFile } from "#platform/text-file.ts";

import { createCatchUp } from "../catch-up.ts";
import type { Entitlement } from "../entitlement.ts";
import type { Focus } from "../focus.ts";
import { createGmailNavigation } from "../gmail-navigation.ts";
import { serveGmailContract } from "../gmail-page.ts";
import type { GmailPageDeps } from "../gmail-page.ts";
import { createInbox } from "../inbox.ts";
import { createMailActions } from "../mail-actions.ts";
import type { MailPoller } from "../mail.ts";
import type { Overlays } from "../overlay.ts";
import type { Profiles } from "../profiles.ts";
import type { SenderIcons } from "../sender-icons.ts";
import type { SenderRegistry } from "../senders.ts";
import { createSentCompose } from "../sent-compose.ts";
import type { SettingsStore } from "../settings.ts";
import { createShowGmail } from "../show-gmail.ts";
import type { createTabViews } from "../tab-views.ts";
import { createUserStyles, userStylesPath } from "../user-styles.ts";
import { revealWindow } from "../windows.ts";
import { wireDarkEmails } from "./dark-emails.ts";
import { wireSenderIcons } from "./sender-icons.ts";
import { exposeSettingsToSuite, gmailPageCapture } from "./test-build.ts";

/**
 * Gmail's page contract, its switches following the settings, which the
 * suite's build alone may also switch from outside. Answers with what tells
 * a profile's page to catch up, at most every 2 s, and what closes a compose
 * window after sending.
 */
const serveGmailPage = ({
  gmailOrigin,
  senders,
  profiles,
  settings,
  userStyles,
  senderIcons,
  overlays,
  background,
  mainWindow,
  linkOpener,
  onUnreadCount,
  onOutOfOffice,
  log,
}: {
  log: Log;
  senderIcons: SenderIcons;
  linkOpener: SystemBrowser;
  onUnreadCount: NonNullable<GmailPageDeps["onUnreadCount"]>;
  onOutOfOffice: NonNullable<GmailPageDeps["onOutOfOffice"]>;
  mainWindow: Pick<PlainWindow, "isVisible" | "isMinimized">;
  gmailOrigin: string | undefined;
  senders: SenderRegistry;
  profiles: Pick<Profiles, "get" | "onChange">;
  settings: SettingsStore;
  userStyles: () => Promise<string>;
  overlays: Overlays;
  background: boolean;
}) => {
  exposeSettingsToSuite(settings);

  if (gmailOrigin === undefined) {
    return {
      catchUp: createCatchUp(() => false),
      navigate: () => false,
      composeWindow: noop,
      isReady: () => false,
      onReadyChange: noop,
      pageGone: noop,
      sentCompose: { undo: noop },
    };
  }

  const sentCompose = createSentCompose({
    enabled: () => settings.get("closeComposeWindowAfterSend"),
    windows: createSentWindows((window) => {
      revealWindow(window, background);
    }),
    overlays,
    mainWindowShown: () => mainWindow.isVisible() && !mainWindow.isMinimized(),
    undoPage: (webContentsId) => {
      // oxlint-disable-next-line no-use-before-define -- the page reports the sends this takes back
      gmailPage.undo(webContentsId);
    },
    // A window that waited while the setting went off stops watching now.
    released: () => {
      // oxlint-disable-next-line no-use-before-define -- the page reports the sends this takes back
      gmailPage.pushWatch();
    },
  });
  const capture = gmailPageCapture();
  const isGmailTab = (key: TabKey) =>
    findTab(profiles.get(), key)?.app === "gmail";
  const darkEmails = wireDarkEmails({
    senders,
    settings,
    gmailOrigin,
    isGmailTab,
    log,
  });
  const gmailPage = serveGmailContract({
    ipc: createIpc(),
    senders,
    isGmailTab,
    gmailOrigin,
    features: () => gmailFeatures(settings.get),
    userStyles,
    // The run's view of the state, which holds none on the free version.
    labelColors: (profileId) =>
      profileLabelColorsStylesheet(profiles.get(), profileId),
    senderIcons: {
      // Off on the free version, which the license's recheck tells.
      on: () => settings.get("showSenderIcons"),
      stylesheet: (domains) =>
        senderIconsStylesheet(senderIcons.icons(domains)),
    },
    // A window already waiting on its send finishes as it started.
    watchSent: (webContentsId) =>
      settings.get("closeComposeWindowAfterSend") ||
      sentCompose.waits(webContentsId),
    openLink: linkOpener.open,
    ...capture,
    onSent: (webContentsId, notice) => {
      if (capture) {
        capture.onSent(webContentsId, notice);
      }

      sentCompose.notice(webContentsId, notice);
    },
    onComposeDocument: sentCompose.newDocument,
    onGmailDark: darkEmails.gmailDark,
    onUnreadCount,
    onOutOfOffice,
    log,
  });

  for (const feature of GMAIL_FEATURES) {
    settings.onChange(feature, gmailPage.push);
  }

  settings.onChange("showSenderIcons", gmailPage.pushSenderIcons);
  senderIcons.onChange(gmailPage.pushSenderIcons);
  settings.onChange("closeComposeWindowAfterSend", gmailPage.pushWatch);
  // A license's recheck tells these listeners too.
  profiles.onChange(gmailPage.pushLabelColors);

  return {
    catchUp: createCatchUp(gmailPage.catchUp),
    navigate: gmailPage.navigate,
    composeWindow: gmailPage.composeWindow,
    isReady: gmailPage.isReady,
    onReadyChange: gmailPage.onReadyChange,
    pageGone: gmailPage.pageGone,
    sentCompose,
  };
};

/**
 * What shows and drives Gmail from outside its page: opening a message or a
 * view in the profile's Gmail tab, Gmail's page contract and its catch-up,
 * the actions a notification or the unified inbox takes on a message, and
 * the unified inbox.
 */
export const wireGmail = ({
  lifecycle,
  sessions,
  power,
  senders,
  settings,
  profiles,
  views,
  overlays,
  focus,
  mail,
  gmail,
  gmailHome,
  gmailOrigin,
  showOwnWindow,
  revealGmail,
  entitlement,
  background,
  mainWindow,
  linkOpener,
  onUnreadCount,
  onOutOfOffice,
  log,
}: {
  background: boolean;
  /** What opens a link of a page's in the default browser, asking first. */
  linkOpener: SystemBrowser;
  /** Told of what each Gmail tab's page shows beside Inbox. */
  onUnreadCount: NonNullable<GmailPageDeps["onUnreadCount"]>;
  onOutOfOffice: NonNullable<GmailPageDeps["onOutOfOffice"]>;
  /** The main window, whose toast says a compose window sent. */
  mainWindow: Pick<PlainWindow, "isVisible" | "isMinimized">;
  entitlement: Pick<Entitlement, "can">;
  lifecycle: ReturnType<typeof createAppLifecycle>;
  sessions: ReturnType<typeof createSessions>;
  power: ReturnType<typeof createPower>;
  senders: SenderRegistry;
  settings: SettingsStore;
  profiles: Profiles;
  views: ReturnType<typeof createTabViews>;
  overlays: Overlays;
  focus: Focus;
  mail: MailPoller;
  gmail: App | undefined;
  gmailHome: string;
  gmailOrigin: string | undefined;
  showOwnWindow: (key: TabKey) => void;
  revealGmail: (profileId: string) => void;
  log: Log;
}) => {
  const homeOf = (profileId: string) =>
    gmail ? appHome(profiles.get(), profileId, gmail) : gmailHome;
  const showGmail = createShowGmail({
    state: profiles.get,
    openInGmailTab: async (profileId, url) => {
      if (gmail) {
        await views.open(profileId, gmail, url);
      }
    },
    selectTab: views.select,
    selectProfile: profiles.select,
    closeInbox: () => {
      // oxlint-disable-next-line no-use-before-define -- the inbox opens messages through this
      inbox.setOpen(false);
    },
    home: homeOf,
    log,
  });
  const senderIcons = wireSenderIcons({
    userDataPath: lifecycle.userDataPath,
    log,
  });
  const gmailPage = serveGmailPage({
    gmailOrigin,
    senders,
    profiles,
    settings,
    userStyles: createUserStyles({
      read: createTextFile(userStylesPath(lifecycle.userDataPath)).read,
      log,
      allowed: () => entitlement.can("userStyles"),
    }),
    senderIcons,
    overlays,
    background,
    mainWindow,
    linkOpener,
    onUnreadCount,
    onOutOfOffice,
    log,
  });
  const { catchUp, sentCompose } = gmailPage;
  const navigateGmail = createGmailNavigation({
    send: gmailPage.navigate,
    composeWindow: gmailPage.composeWindow,
    // Off on the free version, which the license's recheck tells.
    composeInWindow: () => settings.get("openComposeInNewWindow"),
    jumpTo: showGmail.jumpTo,
    openMessage: showGmail.openMessage,
    // The person asked for it from the menu or a shortcut, so, as a
    // notification's click, it may take the foreground; never under the
    // background flag.
    reveal: revealGmail,
    home: homeOf,
  });

  // A removed profile's pending catch-up is dropped with it.
  profiles.onChange(catchUp.follow);
  // Gmail's own push channel can stay down for minutes after a wake.
  power.onResume(() => {
    catchUp.requestAll(profiles.get());
  });

  const mailActions =
    gmailOrigin === undefined
      ? undefined
      : createMailActions({
          post: (profileId, request, signal) =>
            sessions.post(
              profilePartition(profileId),
              `${gmailOrigin}${request.path}`,
              request.body,
              signal
            ),
          pokeNow: mail.pokeNow,
          catchUp: catchUp.request,
          log,
        });
  const inbox = createInbox({
    mail,
    run: (profileId, action, messageId) =>
      mailActions
        ? mailActions.run(profileId, action, messageId)
        : Promise.resolve({ kind: "failed", reason: "no Gmail" }),
    open: async (profileId, url) => {
      await showGmail.openMessage(profileId, url);

      const own = gmailOwnWindow(profiles.get(), profileId);

      // Not back to the inbox's button: the message is what was asked for.
      if (own) {
        showOwnWindow(own);
      } else {
        focus.focus([{ kind: "front" }]);
      }
    },
    inbox: gmailHome,
    includes: (profileId) => settings.get("unifiedInbox", profileId),
    initial: profiles.get(),
    overlay: {
      isOpen: () => overlays.current()?.kind === "inbox",
      open: () => {
        overlays.open({ kind: "inbox" });
      },
      close: () => {
        overlays.close();
      },
    },
    allowed: () => entitlement.can("unifiedInbox"),
    senderIcons: (domains) =>
      settings.get("showSenderIcons")
        ? Object.fromEntries(senderIcons.icons(domains))
        : null,
    log,
  });

  mail.onPoll(inbox.polled);
  settings.onChange("unifiedInbox", inbox.refresh);
  settings.onChange("showSenderIcons", inbox.refresh);
  senderIcons.onChange(inbox.refresh);

  return {
    showGmail,
    navigateGmail,
    mailActions,
    inbox,
    sentCompose,
    /** Whether a profile's Gmail page shows Gmail, which Mail > Compose waits for. */
    gmailReady: {
      isReady: gmailPage.isReady,
      onChange: gmailPage.onReadyChange,
      pageGone: gmailPage.pageGone,
    },
  };
};
