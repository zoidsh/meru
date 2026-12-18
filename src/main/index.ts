import { homedir } from "node:os";
import path from "node:path";

import { once, pick } from "es-toolkit";

import { SHELL_ENTITLEMENT_CALL_NAMES } from "#contract/entitlement-channels.ts";
import { withAccessKeys } from "#core/access-keys.ts";
import { entitledApps } from "#core/apps.ts";
import { launchWindow } from "#core/launch-window.ts";
import { scrub } from "#core/log.ts";
import { coversPage, overlayRectangle } from "#core/overlay.ts";
import { sessionPermissions } from "#core/permissions.ts";
import type { Platform } from "#core/platform.ts";
import { partitionProfileId } from "#core/state.ts";
import {
  activateLanguage,
  AVAILABLE_LANGUAGES,
  resolveLanguage,
} from "#i18n/index.ts";
import { createAppLifecycle } from "#platform/app.ts";
import { createErrorDialog } from "#platform/dialog.ts";
import { createDisplays } from "#platform/displays.ts";
import { createIpc } from "#platform/ipc.ts";
import { createLogFile } from "#platform/log-file.ts";
import { watchMenuKeys } from "#platform/menu-key.ts";
import { setApplicationMenu } from "#platform/menu.ts";
import { createAppProtocol } from "#platform/protocol.ts";
import { createSpellChecker } from "#platform/spellcheck.ts";
import { createSwipeGestures } from "#platform/swipe-gesture.ts";
import { createSystemInfo } from "#platform/system-info.ts";
import { createSystemQuiet } from "#platform/system-quiet.ts";
import { createTextFile } from "#platform/text-file.ts";
import { createTheme } from "#platform/theme.ts";
import { nodeUserDataFiles } from "#platform/user-data-files.ts";
import { windowIdOfHandle } from "#platform/view-host.ts";
import { createWindowFactory } from "#platform/window.ts";

import { buildLaunchMenuTemplate } from "./application-menu.ts";
import { createDeleteBrowsingData } from "./browsing-data.ts";
import { COMMANDS } from "./commands.ts";
import { entitlementHandlers } from "./entitlement-handlers.ts";
import { createFailures } from "./failures.ts";
import { createFocus } from "./focus.ts";
import { createTabShower } from "./google-app-notifications.ts";
import { createKeymap } from "./keymap.ts";
import { createLanguage } from "./language.ts";
import { createLogger, LOG_FILE } from "./logger.ts";
import { createMenuKeys } from "./menu-keys.ts";
import { createSoundingNotifier } from "./notification-sounds.ts";
import { createOutOfOffice } from "./out-of-office.ts";
import { closeCovering, createOverlays } from "./overlay.ts";
import { createProfileQuestion } from "./profile-question.ts";
import { wipeAfterReset } from "./reset-meru.ts";
import { createSenderRegistry } from "./senders.ts";
import { SETTINGS_FILE_NAME } from "./settings.ts";
import { createShellSource, serveShellContract } from "./shell-ipc.ts";
import {
  createTrialChoice,
  followLicenseNotice,
  readShellPro,
  showsTrialFooter,
} from "./shell-pro.ts";
import { createShellWindow } from "./shell-window.ts";
import { createSpellcheck } from "./spellcheck.ts";
import {
  createContactSupport,
  licenseMailto,
  supportTopicMailto,
} from "./support.ts";
import { createTabViews } from "./tab-views.ts";
import { followThemeSetting } from "./theme.ts";
import { revealWindow } from "./windows.ts";
import { wireAddProfile } from "./wiring/add-profile.ts";
import { wireClosedTabs } from "./wiring/closed-tabs.ts";
import { wireContentBlocker } from "./wiring/content-blocker.ts";
import { wireDownloads } from "./wiring/downloads.ts";
import {
  answerLinks,
  receiveLinks,
  registerAsMailApp,
  wireComposeWindows,
} from "./wiring/email-links.ts";
import { wireFind } from "./wiring/find.ts";
import { wireFrameColors } from "./wiring/frame-colors.ts";
import { wireGmail } from "./wiring/gmail.ts";
import { wireGoogleAppNotifications } from "./wiring/google-app-notifications.ts";
import { wireHardwareAcceleration } from "./wiring/hardware-acceleration.ts";
import { wireHoveredLink } from "./wiring/hovered-link.ts";
import { wireIdleSleep } from "./wiring/idle-sleep.ts";
import { wireKeepAlive } from "./wiring/keep-alive.ts";
import { wireLauncher } from "./wiring/launcher.ts";
import { wireLinks } from "./wiring/links.ts";
import { wireMailFeed } from "./wiring/mail-feed.ts";
import { wireMeetCall } from "./wiring/meet-call.ts";
import { wireMenu } from "./wiring/menu.ts";
import { wireMeruLinks } from "./wiring/meru-links.ts";
import { wireNotifications } from "./wiring/notifications.ts";
import { wireOwnWindows } from "./wiring/own-windows.ts";
import { wirePageMenu } from "./wiring/page-menu.ts";
import { wireScreenPicker } from "./wiring/screen-picker.ts";
import { wireScrollEdges } from "./wiring/scroll-edges.ts";
import { wireSettingsWindow } from "./wiring/settings-window.ts";
import { wireShellContract } from "./wiring/shell-contract.ts";
import { wireShellDocuments } from "./wiring/shell-documents.ts";
import { wireShellRecovery } from "./wiring/shell-recovery.ts";
import { APP_SCHEME, resolveShell } from "./wiring/shell-source.ts";
import { wireSleep } from "./wiring/sleep.ts";
import { wireSoundFiles } from "./wiring/sound-files.ts";
import { wireStores } from "./wiring/stores.ts";
import { wireSwipeNavigation } from "./wiring/swipe-navigation.ts";
import {
  soundOutput,
  suiteRunsInBackground,
  systemBrowser as suiteSystemBrowser,
  systemClipboard,
  systemNotifier,
  testBuildSetup,
  windowControlsRecorder,
} from "./wiring/test-build.ts";
import { wireTray } from "./wiring/tray.ts";
import { wireTwoFingerSwipe } from "./wiring/two-finger-swipe.ts";
import { wireUnreadCount } from "./wiring/unread-count.ts";
import { wireUpdateCard } from "./wiring/update-card.ts";
import { wireUpdates } from "./wiring/updates.ts";
import { startWindowControls } from "./wiring/window-controls.ts";

const {
  apps,
  signInOrigins,
  landingOrigins,
  keepAliveUrl,
  keepAliveTiming,
  contextMenus,
} = testBuildSetup();

/** v3's account id, so a profile id is the account id v3 would have made. */
const newId = () => crypto.randomUUID();

const lifecycle = createAppLifecycle();
const errorDialog = createErrorDialog();

const logger = createLogger({
  file: createLogFile(path.join(lifecycle.userDataPath, LOG_FILE)),
  context: {
    home: homedir(),
    dataDir: lifecycle.userDataPath,
    appDir: lifecycle.appPath,
  },
  now: () => new Date(),
  // Main's one console call, so `pnpm dev`, `pnpm start` and the suite's
  // kept logs show each line as the file has it.
  echo: (line) => {
    console.error(line);
  },
});
const { log } = logger;

// Whatever the quit or a crash's exit leaves waiting.
process.on("exit", logger.flushSync);

const failures = createFailures({
  productName: lifecycle.name,
  showErrorDialog: errorDialog.show,
  log,
  exit: lifecycle.exit,
});

process.on("uncaughtException", failures.report);
process.on("unhandledRejection", failures.report);

lifecycle.onBeforeQuit(failures.markQuitting);

const start = async () => {
  const shellSource = resolveShell();

  const isTestBackground = suiteRunsInBackground();

  if (isTestBackground) {
    lifecycle.preventActivation();
  }

  // For a desktop other sessions share: open behind whatever is in front.
  const background =
    isTestBackground ||
    process.env.MERU_BACKGROUND === "1" ||
    process.argv.includes("--background");

  if (!lifecycle.requestSingleInstanceLock()) {
    lifecycle.quit();

    return;
  }

  logger.started({
    productName: lifecycle.name,
    version: lifecycle.version,
    build: MERU_E2E_BUILD ? "e2e" : MERU_BUILD_MODE,
    os: process.platform,
    osVersion: process.getSystemVersion(),
    arch: process.arch,
    electron: process.versions.electron,
  });
  // Once the lock is held, so a second instance never wipes the running
  // one's folder, and blocking, so it is done before `ready`, before any
  // session exists and before the hardware acceleration's read below.
  wipeAfterReset({
    userDataPath: lifecycle.userDataPath,
    files: nodeUserDataFiles,
    log,
  });
  // Once, though a held quit runs the quit's listeners again.
  lifecycle.onBeforeQuit(
    once(() => {
      log("app-quitting");
    })
  );

  // Before `ready`, so the link that launches Meru is heard.
  const incomingLinks = receiveLinks(lifecycle, log);

  // Guards a GNOME crash in GTK 4.
  if (process.platform === "linux") {
    lifecycle.appendSwitch("gtk-version", "3");
  }

  // Electron gives a Document Picture-in-Picture window no native host
  // (electron#39633), so it closes as it opens and Google Chat ends its huddle.
  lifecycle.appendSwitch(
    "disable-blink-features",
    "DocumentPictureInPictureAPI"
  );

  if (process.platform === "win32") {
    lifecycle.setAppUserModelId(MERU_APP_ID);
  }

  // Synchronous and before the first await, so it is done before `ready`.
  const hardwareAccelerationAtLaunch = wireHardwareAcceleration({
    settingsFile: createTextFile(
      path.join(lifecycle.userDataPath, SETTINGS_FILE_NAME)
    ),
    lifecycle,
    platform: process.platform as Platform,
  });

  // Linux's commands run while the app gets ready and the stores load.
  const windowControlsAtLaunch = startWindowControls({
    platform: process.platform as Platform,
    log,
  });

  const appProtocol = createAppProtocol();

  appProtocol.registerPrivilegedScheme(APP_SCHEME);

  await lifecycle.whenReady();

  // Ahead of every other resume listener, so a wake is cleared first.
  const sleep = wireSleep({ log });

  shellSource.apply(appProtocol);

  // Until the settings say otherwise, for whatever the stores tell first.
  activateLanguage(resolveLanguage(lifecycle.preferredLanguages()));

  const clipboard = systemClipboard();
  const {
    platform,
    isMacOS,
    sessions,
    profiles,
    sidebar,
    doNotDisturb,
    settings,
    settingsFile,
    entitlement,
    licenseRequests,
    firstRefresh,
    storesSettled,
  } = await wireStores({ log, lifecycle, newId, clipboard });

  logger.follow(() => profiles.get().profiles);

  // Decided once, from the entitlement read at launch.
  const trialChoice = createTrialChoice({ entitlement });

  const keymap = createKeymap({
    platform,
    appName: lifecycle.name,
    commands: COMMANDS,
    settings,
  });

  // Before anything that shows a string, as the entitlement's launch prompt.
  const language = createLanguage({
    settings,
    available: AVAILABLE_LANGUAGES,
    preferredLanguages: lifecycle.preferredLanguages,
    activate: activateLanguage,
  });

  // A renderer's first paint is in the language it is loaded with; a change
  // after reaches it through its contract.
  const shellUrl = new URL(shellSource.url);

  shellUrl.searchParams.set("lang", language.current());

  const settingsUrl = new URL(shellSource.settingsUrl);
  const settingsUrlNow = () => {
    settingsUrl.searchParams.set("lang", language.current());

    return settingsUrl.href;
  };

  // Built by hand: URL's `origin` is "null" for a scheme it does not know.
  const shellOrigin = `${shellUrl.protocol}//${shellUrl.host}`;
  const settingsOrigin = `${settingsUrl.protocol}//${settingsUrl.host}`;
  const ipc = createIpc();

  const windowControls = await windowControlsAtLaunch.decide(settings);
  const theme = createTheme();

  followThemeSetting({ theme, settings });

  const displays = createDisplays();
  const frameColors = wireFrameColors({
    theme,
    settings,
    profiles,
    trialChoice,
  });
  const shell = createShellWindow({
    // The trial-ended screen shows whatever Open in the background says:
    // until the person chooses, no tray or Dock item of Meru's can bring it.
    atLaunch: trialChoice.waiting()
      ? "shown"
      : launchWindow({
          openInBackground: settings.get("openInBackground"),
          platform,
          trayShown: settings.get("tray"),
        }),
    windows: createWindowFactory(contextMenus),
    displays,
    title: lifecycle.name,
    url: shellUrl.href,
    preloadPath: path.join(import.meta.dirname, "preload-shell.cjs"),
    platform,
    background,
    frameColors: frameColors.mainWindow,
    windowControls: windowControls.shown,
    onControlsPainted: windowControlsRecorder(),
  });

  frameColors.onChange(shell.recolor);

  const senders = createSenderRegistry();

  senders.register(shell.window.webContentsId, { role: "shell" });
  wireShellRecovery({ log, lifecycle, errorDialog, shell });

  // A page's links leave through the opener, which asks first; Meru's own, as
  // Open in Browser, through `systemBrowser`, which asks nothing. Both show
  // the default-browser alert while Meru is the default browser.
  const {
    linkOpener,
    ownLinks: systemBrowser,
    trustedSites,
  } = wireLinks({
    log,
    platform,
    settings,
    systemBrowser: suiteSystemBrowser(),
    clipboard,
  });
  const launchHandlers = pick(
    entitlementHandlers({ entitlement, licenseRequests, systemBrowser }),
    SHELL_ENTITLEMENT_CALL_NAMES
  );
  const pro = () =>
    readShellPro({ entitlement, licenseRequests, trialChoice, profiles });
  // Not the profiles, which the app's shell state follows already.
  const onProChange = (listener: () => void) => {
    entitlement.onChange(listener);
    licenseRequests.onChange(listener);
  };
  // Served from the first paint, so the trial-ended screen can draw before
  // anything of a profile exists. The screen stays until the app's state
  // takes over, so the shell opens nothing of the app before main listens.
  const shellContract = createShellSource({
    handlers: launchHandlers,
    state: {
      read: () => ({
        language: language.current(),
        pro: { ...pro(), trialChoice: true },
      }),
      onChange: (listener) => {
        const stops = [
          language.onChange(listener),
          entitlement.onChange(listener),
          licenseRequests.onChange(listener),
        ];

        return () => {
          for (const stop of stops) {
            stop();
          }
        };
      },
    },
  });

  serveShellContract({
    ipc,
    senders,
    shellOrigin,
    ...shellContract,
    log,
  });

  let shellLoaded = false;

  if (trialChoice.waiting()) {
    // Nothing of a profile runs until the person chooses: no view, session,
    // mail check, notification, tray or unified inbox, and no command that
    // would reach one.
    setApplicationMenu(
      withAccessKeys(
        buildLaunchMenuTemplate({ platform, appName: lifecycle.name }),
        platform
      )
    );

    const reveal = () => {
      if (trialChoice.waiting()) {
        revealWindow(shell.window, background);
      }
    };

    lifecycle.onActivate(reveal);
    lifecycle.onSecondInstance(reveal);
    await shell.load();
    shellLoaded = true;

    if (!background) {
      shell.window.focusPage();
    }

    await trialChoice.chosen;
  }

  const frame = () => ({
    sidebar: sidebar.current(),
    trialFooter: showsTrialFooter(entitlement),
  });

  const focus = createFocus({
    window: shell.window,
    focusWhileInactive: isTestBackground,
    // oxlint-disable-next-line no-use-before-define -- asked as focus moves, once both exist
    overlayCoversPages: () => coversPage(overlays.current()),
    // oxlint-disable-next-line no-use-before-define -- asked as focus moves, once both exist
    ownWindow: (key) => ownWindows.window(key),
    resolve: (target) => {
      switch (target.kind) {
        case "shell": {
          return shell.window.focusPage;
        }
        case "overlay": {
          // oxlint-disable-next-line no-use-before-define -- resolved as focus moves, once both exist
          return overlays.focuser();
        }
        case "window": {
          // oxlint-disable-next-line no-use-before-define -- resolved as focus moves, once both exist
          return views.ownWindowFocuser(target.key);
        }
        case "windowCard": {
          // oxlint-disable-next-line no-use-before-define -- resolved as focus moves, once both exist
          return hasWindowCard(target.key)
            ? // oxlint-disable-next-line no-use-before-define -- resolved as focus moves, once both exist
              ownWindows.cardFocuser(target.key)
            : undefined;
        }
        case "windowFind": {
          // oxlint-disable-next-line no-use-before-define -- resolved as focus moves, once both exist
          return find.bar(target.key)
            ? // oxlint-disable-next-line no-use-before-define -- resolved as focus moves, once both exist
              ownWindows.findFocuser(target.key)
            : undefined;
        }
        default: {
          // oxlint-disable-next-line no-use-before-define -- resolved as focus moves, once both exist
          return views.focuser();
        }
      }
    },
  });

  const overlays = createOverlays({
    focus,
    initial: profiles.get(),
    bounds: (overlay) =>
      overlayRectangle(
        shell.window.getContentAreaSize(),
        frame(),
        platform,
        overlay,
        overlay.kind === "find"
          ? // oxlint-disable-next-line no-use-before-define -- placed as the overlay opens, once both exist
            views.panes()?.find((pane) => pane.tabId === overlay.tabId)
          : undefined
      ),
    log,
  });

  const { ownWindows, showOwnWindow, revealGmail, openTab } = wireOwnWindows({
    log,
    apps,
    platform,
    windowControls: windowControls.shown,
    background,
    isTestBackground,
    lifecycle,
    contextMenus,
    displays,
    frameColors,
    shell,
    profiles,
    storesSettled,
    focus,
    // oxlint-disable-next-line no-use-before-define -- no window closes before the views exist
    sleepTab: (key) => views.sleep(key),
    // oxlint-disable-next-line no-use-before-define -- no tab is shown before the views exist
    wakeInWindow: (key) => views.wakeInWindow(key),
  });

  // One for every kind, so the suite's build captures them in one list, and
  // one sound output, since the suite's build captures what the last one made.
  const sound = soundOutput({
    ipc,
    shellId: shell.window.webContentsId,
    shellOrigin,
    background,
    systemQuiet: createSystemQuiet(),
    log,
  });
  const notifier = createSoundingNotifier({
    notifier: systemNotifier(),
    setting: settings.get,
    now: () => new Date(),
    output: sound,
    files: wireSoundFiles({
      userDataPath: lifecycle.userDataPath,
      background,
      settings,
      profiles,
      log,
    }),
    asleep: sleep.asleep,
    log,
  });
  const {
    downloads,
    files: downloadFiles,
    watch: watchDownloads,
  } = wireDownloads({
    log,
    platform,
    isMacOS,
    background,
    shell,
    profiles,
    settings,
    overlays,
    ownWindows,
    focus,
    notifier,
    newId,
  });

  const { barsAwaited } = wireShellDocuments({
    shell,
    senders,
    focus,
    overlays,
    ownWindows,
    // oxlint-disable-next-line no-use-before-define -- no key reaches a document before the menu exists
    handleKey: (input) => menu.handleKey(input),
    log,
  });

  const {
    network,
    gmail,
    gmailHome,
    gmailOrigin,
    isGmailTab,
    inboxTypes,
    mail,
    pollProfiles,
    power,
  } = wireMailFeed({
    log,
    apps,
    sessions,
    profiles,
    settings,
    doNotDisturb,
    sleep,
  });
  const unreadCounts = wireUnreadCount({ mail, settings, profiles, senders });
  const outOfOffice = createOutOfOffice();

  wirePageMenu({
    log,
    platform,
    contextMenus,
    senders,
    isGmailTab,
    address: mail.address,
    can: entitlement.can,
    clipboard,
    browser: systemBrowser,
    downloads,
  });
  wireHoveredLink({ senders, theme });

  const contentBlocker = wireContentBlocker({ settings, signInOrigins });
  const scrollEdges = wireScrollEdges({ ipc, senders, sessions, isMacOS, log });
  // macOS checks spelling with its own, whatever a session is given.
  const spellcheck = isMacOS
    ? undefined
    : createSpellcheck({
        checker: createSpellChecker(),
        settings,
        log,
      });
  const googleAppPreload = path.join(
    import.meta.dirname,
    "preload-google-app.cjs"
  );
  const docsPreload = path.join(import.meta.dirname, "preload-docs.cjs");
  const preloadsGiven: (readonly [string, string])[] = [
    ["gmail", path.join(import.meta.dirname, "preload-gmail.cjs")],
    ...apps
      .filter((app) => app.permissions.includes("notifications"))
      .map((app) => [app.id, googleAppPreload] as const),
    ...apps
      .filter((app) => app.deprecatedPaste)
      .map((app) => [app.id, docsPreload] as const),
  ];
  const preloads = new Map<string, string>(preloadsGiven);

  // A view takes one preload, so an app given two would silently lose one.
  if (preloads.size !== preloadsGiven.length) {
    throw new Error("An app is given more than one preload");
  }
  const { addProfile, addProfileFromPage } = wireAddProfile({
    profiles,
    entitlement,
    overlays,
    // oxlint-disable-next-line no-use-before-define -- no profile is added before the inbox exists
    closeInbox: () => inbox.setOpen(false),
  });
  // Read at each link and each pick, for the profile it opens in, so a
  // change applies to the next one.
  const appOpening = (profileId: string) => ({
    openAppsInMeru: settings.get("openAppsInMeru", profileId),
    appsInDefaultBrowser: settings.get("appsInDefaultBrowser", profileId),
  });
  const tabApps = () => entitledApps(apps, entitlement.can("workspaceApps"));
  // Read at each check, so a change of the profile's switch applies to its
  // pages at their next look.
  const allowsInSession = (partition: string) =>
    sessionPermissions(apps, () =>
      settings.get("googleAppNotifications", partitionProfileId(partition))
    );
  const prepareSession = (partition: string) => {
    sessions.guard(partition, allowsInSession(partition));
    contentBlocker.prepare(partition);
    spellcheck?.prepare(partition);
    scrollEdges.prepare(partition);
    watchDownloads(partition, (webContentsId) => {
      // oxlint-disable-next-line no-use-before-define -- no download starts before a view exists
      views.closeIfOnlyDownloading(webContentsId);
    });
  };
  const views = createTabViews({
    frame,
    platform,
    window: shell.window,
    ownWindows,
    apps,
    tabApps,
    appOpening,
    signInOrigins,
    landingOrigins,
    background,
    systemBrowser: linkOpener,
    network,
    senders,
    state: profiles.get,
    openTab,
    selectTab: profiles.selectTab,
    // oxlint-disable-next-line no-use-before-define -- no link is followed before startup ends
    showLinksTab: (key) => showLinksTab(key),
    closeTab: profiles.closeTab,
    newId,
    addProfile: addProfileFromPage,
    storeMailbox: profiles.setDelegatedAccountId,
    // No key reaches a view before the menu below exists, as nothing between
    // them awaits.
    // oxlint-disable-next-line no-use-before-define -- the menu runs the views' commands
    handleKey: (input, from) => menu.handleKey(input, from),
    // oxlint-disable-next-line no-use-before-define -- as the views' keys
    handleWindowKey: (input, from) => menu.handleWindowKey(input, from),
    // oxlint-disable-next-line no-use-before-define -- no wheel reaches a view before the menu exists
    onWheelZoom: (change, from) => {
      void zoom(change, from);
    },
    // A window that loads Gmail, or leaves it, changes whether zoom is
    // offered; none opens before the menu exists.
    // oxlint-disable-next-line no-use-before-define -- as the views' keys
    onWindowNavigated: () => menu.refresh(),
    preloadFor: (app) => preloads.get(app),
    prepareSession,
    updatePages: profiles.updatePages,
    onFocus: () => {
      focus.frontFocused();
    },
    onOwnWindowFocus: (key) => {
      focus.noteFocused({ kind: "window", key });
    },
    // Its bar stays behind: the search ends and the page is cleared.
    onMoved: (key) => {
      // oxlint-disable-next-line no-use-before-define -- no tab moves before startup ends
      find.moved(key);
    },
    onStrayFocus: focus.giveBack,
    // At launch and after a switch, typing reaches the page without a click;
    // with no tab open, the shell, whose New tab is what there is to do.
    onFront: () => {
      focus.focus([{ kind: "front" }, { kind: "shell" }]);
    },
    // Gmail puts the count in its title, so the badge follows the page.
    onPageChange: (key) => {
      if (isGmailTab(key)) {
        mail.pokeForPage(key.profileId);
      }
    },
    onLoaded: (key, page) => {
      void inboxTypes.loaded(key, page);
      // oxlint-disable-next-line no-use-before-define -- no page loads before the find bar exists
      find.loaded(key);
    },
    onPageGone: (key) => {
      // oxlint-disable-next-line no-use-before-define -- no page fails before Gmail's contract is served
      gmailReady.pageGone(key);
    },
    onNavigated: (key, inPage) => {
      // oxlint-disable-next-line no-use-before-define -- no page navigates before the find bar exists
      find.navigated(key, inPage);

      if (!inPage) {
        // oxlint-disable-next-line no-use-before-define -- no page navigates before the picker exists
        screenPicker.navigated(key);
      }
    },
    onFound: (key, result) => {
      // oxlint-disable-next-line no-use-before-define -- no page answers before the find bar exists
      find.found(key, result);
    },
    log,
  });

  // The quit waits for the stores' writes, so the pages' last second is
  // queued ahead of that wait.
  lifecycle.onBeforeQuit(views.writePages);
  shell.window.onSessionEnd(views.writePages);

  const find = wireFind({ views, overlays, focus, ownWindows, barsAwaited });

  wireSwipeNavigation({ shell, ownWindows, views, overlays });
  wireTwoFingerSwipe({
    log,
    load: () => createSwipeGestures(process.platform as Platform),
    windowIdOf: windowIdOfHandle,
    shell,
    ownWindows,
    views,
    overlays,
    scrollEdges,
    settings,
  });

  const { screenPicker, hasWindowCard } = wireScreenPicker({
    log,
    platform,
    background,
    mainWindowShown: () =>
      shell.window.isVisible() && !shell.window.isMinimized(),
    apps,
    sessions,
    senders,
    profiles,
    views,
    ownWindows,
    overlays,
    downloads,
    focus,
    settings,
  });

  const {
    showGmail,
    navigateGmail,
    mailActions,
    inbox,
    sentCompose,
    gmailReady,
  } = wireGmail({
    log,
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
    mainWindow: shell.window,
    linkOpener,
    onUnreadCount: unreadCounts.report,
    onOutOfOffice: outOfOffice.report,
  });

  // A links tab taking a link shows as a notification's click shows a tab.
  const showLinksTab = createTabShower({
    state: profiles.get,
    showOwnWindow,
    selectTab: views.select,
    selectProfile: profiles.select,
    closeInbox: () => {
      closeCovering(overlays, downloads);
    },
    revealMainWindow: () => {
      revealWindow(shell.window, background);
    },
    log,
  });

  const { livePageUrl, openApp, bookmarks } = wireLauncher({
    log,
    platform,
    apps,
    appOpening,
    systemBrowser: linkOpener,
    shell,
    frame,
    profiles,
    views,
    overlays,
    showOwnWindow,
  });

  const { showTestNotification } = wireNotifications({
    log,
    isMacOS,
    settings,
    profiles,
    mail,
    gmail,
    mailActions,
    showGmail,
    revealGmail,
    clipboard,
    notifier,
    sleep,
  });

  wireGoogleAppNotifications({
    log,
    ipc,
    senders,
    apps,
    isMacOS,
    background,
    settings,
    profiles,
    views,
    shell,
    showOwnWindow,
    closeInbox: () => {
      inbox.setOpen(false);
    },
    notifier,
  });

  views.reconcile(profiles.get());
  pollProfiles(profiles.get());
  profiles.onChange(inbox.follow);
  profiles.onChange(views.reconcile);
  // After the views, so focus handed back finds the new front tab's.
  profiles.onChange(overlays.follow);

  const closedTabs = wireClosedTabs({
    log,
    apps,
    appOpening,
    newId,
    background,
    shell,
    profiles,
    views,
    overlays,
    downloads,
    entitlement,
    revealGmail,
  });

  wireKeepAlive({
    log,
    allowsInSession,
    lifecycle,
    sessions,
    contentBlocker,
    network,
    profiles,
    views,
    mail,
    settings,
    keepAliveUrl,
    keepAliveTiming,
  });
  wireIdleSleep({ lifecycle, settings, profiles, views, power });
  wireMeetCall({ lifecycle, apps, profiles, views, focus, background, log });
  sidebar.onChange(views.relayout);
  sidebar.onChange(overlays.relayout);
  // The trial footer, coming or going, moves the pages as the sidebar does.
  entitlement.onChange(views.relayout);
  entitlement.onChange(overlays.relayout);

  const updates = await wireUpdates({
    log,
    lifecycle,
    settings,
    runningVersion: createSystemInfo().appVersion(),
    systemBrowser,
  });

  const composeWindows = wireComposeWindows({
    log,
    background,
    platform,
    // No compose window opens before the menu below exists, as nothing
    // between them awaits.
    // oxlint-disable-next-line no-use-before-define -- the menu runs the window's keys
    handleWindowKey: (input, from) => menu.handleWindowKey(input, from),
    // oxlint-disable-next-line no-use-before-define -- as its keys
    onWheelZoom: (change, from) => {
      void zoom(change, from);
    },
    // oxlint-disable-next-line no-use-before-define -- as its keys
    onWindowNavigated: () => menu.refresh(),
    profiles,
    views,
    senders,
    prepareSession,
    gmailHome,
    preload: preloads.get("gmail"),
  });

  const contactSupport = createContactSupport({
    state: profiles.get,
    signedOut: (profileId) => mail.mail(profileId).status === "signedOut",
    compose: composeWindows.open,
    openExternal: systemBrowser.open,
    log,
  });
  // Made only once a waiting launch's trial choice is made, so the keys of
  // the trial-ended screen, which draws no Menu, are never taken.
  const menuKeys = createMenuKeys({ platform, watch: watchMenuKeys });
  const {
    openSettings,
    settingsFocused,
    onSettingsFocusChange,
    settingsPages,
    about,
  } = wireSettingsWindow({
    log,
    menuKeys,
    logs: logger,
    platform,
    keymap,
    downloadFiles,
    isMacOS,
    background,
    lifecycle,
    contextMenus,
    displays,
    theme,
    url: settingsUrlNow,
    origin: settingsOrigin,
    language,
    spellcheck,
    ipc,
    senders,
    settings,
    profiles,
    addProfile,
    mail,
    doNotDisturb,
    sound,
    showTestNotification,
    deleteBrowsingData: createDeleteBrowsingData({
      sessions,
      views,
      mail,
      forgetClosedTabs: closedTabs.forget,
    }),
    hardwareAccelerationAtLaunch,
    windowControls: windowControls.state,
    settingsFile,
    trustedSites,
    entitlement,
    licenseRequests,
    systemBrowser,
    clipboard,
    updates,
    // Google's sign-in is in the profile's Gmail tab, so the window comes
    // forward with it, unless the background flags hold it back.
    signIn: async (profileId) => {
      await showGmail.jumpTo(profileId);
      revealGmail(profileId);
    },
    contactSupport: () => contactSupport(licenseMailto()),
  });

  const { menu, savedSearches, moveToOwnWindow, moveToMainWindow, zoom } =
    wireMenu({
      log,
      platform,
      language,
      background,
      lifecycle,
      shell,
      apps,
      senders,
      profiles,
      views,
      overlays,
      focus,
      find,
      sidebar,
      inbox,
      downloads,
      doNotDisturb,
      openApp,
      bookmarks,
      navigateGmail,
      gmailReady,
      showOwnWindow,
      openSettings,
      settingsFocused,
      onSettingsFocusChange,
      settingsPages,
      entitlement,
      canUpdate: () => updates.read().status !== "unsupported",
      checkForUpdates: () => {
        openSettings();
        settingsPages.open({ section: "about", profileId: null });
        updates.check();
      },
      openInBrowser: async (url) => {
        try {
          await systemBrowser.open(url);
        } catch (error) {
          log("help-link-failed", { code: scrub.code(error) });
        }
      },
      writeToSupport: (topic) => {
        void contactSupport(
          supportTopicMailto(topic, { appName: lifecycle.name, ...about() })
        );
      },
      keymap,
      closedTabs,
      settings,
    });

  const updateCard = wireUpdateCard({
    updates,
    overlays,
    openSettings,
    settingsPages,
    log,
  });

  // A shell reloaded or gone mid-drag never ends the drag it began.
  shell.window.onPageGone(() => {
    updateCard.hold(false);
  });

  const profileQuestion = createProfileQuestion({
    overlays,
    onWindowHide: shell.window.onHide,
  });

  wireShellContract({
    log,
    platform,
    menuKeys,
    keymap,
    language,
    apps,
    shellContract,
    launchHandlers,
    pro,
    onProChange,
    trialFooter: () => showsTrialFooter(entitlement),
    shell,
    profiles,
    views,
    ownWindows,
    overlays,
    find,
    updateCard,
    focus,
    sidebar,
    inbox,
    downloads,
    screenPicker,
    profileQuestion,
    sentCompose,
    mail,
    unreadCounts,
    outOfOffice,
    doNotDisturb,
    openApp,
    savedSearches,
    bookmarks,
    menu,
    showGmail,
    navigateGmail,
    showOwnWindow,
    moveToOwnWindow,
    moveToMainWindow,
    livePageUrl,
    clipboard,
    systemBrowser,
    settings,
    can: entitlement.can,
  });

  wireTray({
    log,
    platform,
    language,
    isMacOS,
    background,
    lifecycle,
    settings,
    theme,
    profiles,
    mail,
    unreadCounts,
    shell,
    showGmail,
    revealGmail,
    doNotDisturb,
    menu,
    entitlement,
  });

  followLicenseNotice({
    entitlement,
    overlays,
    window: shell.window,
    windowActive: focus.windowActive,
    firstRefresh,
  });

  // Loaded already for the trial-ended screen, which then gave way.
  if (!shellLoaded) {
    await shell.load();
  }

  void registerAsMailApp(platform, lifecycle.userDataPath, log);
  answerLinks({
    log,
    incoming: incomingLinks,
    background,
    shell,
    profiles,
    entitlement,
    overlays,
    composeWindows,
    question: profileQuestion,
    apps: () => apps,
    open: wireMeruLinks({
      log,
      background,
      shell,
      profiles,
      mail,
      views,
      inbox,
      overlays,
      apps: tabApps,
      signInOrigins,
      appOpening,
      navigateGmail,
      showOwnWindow,
    }),
  });

  updates.start();

  failures.markStarted();
};

// Not awaited: Electron holds its `ready` event until an ESM entry has finished
// evaluating, so a top-level await on `whenReady()` would never return.
start().catch(failures.report);
