import { platform } from "@electron-toolkit/utils";
import { t } from "@lingui/core/macro";
import { GOOGLE_MEET_URL } from "@meru/shared/constants";
import type { AccountConfig } from "@meru/shared/schemas";
import type { VerticalTabsSessionWidth } from "@meru/shared/tabs";
import type { SelectedDesktopSource } from "@meru/shared/types";
import {
  app,
  type BrowserWindow,
  type IpcMainEvent,
  ipcMain,
  type Session,
  session,
  type WebContents,
} from "electron";
import { serializeError } from "serialize-error";
import { blocker } from "./blocker";
import { config } from "./config";
import { EXTENSION_PAGE_PERMISSIONS, extensions } from "./extensions";
import { Gmail } from "./gmail";
import { log } from "./lib/log";
import { isPermissionSuspended } from "./lib/suspended";
import { createBrowserWindow, getPreloadPath, loadRenderer } from "./lib/window";
import { main } from "./main";
import { areWorkspaceAppNotificationsAllowed } from "./notifications";
import { Tabs } from "./tabs";
import { WorkspaceApp } from "./workspace-app";

/** The source list leaves the picker's own window out by this title. */
export function getDesktopSourcesWindowTitle() {
  return t({
    message: "Choose what to share",
    comment: "Title of the window that picks a screen or a window to share in a Google Meet call",
  });
}

export class Account {
  accountId: AccountConfig["id"];

  session: Session;

  gmail: Gmail;

  tabs: Tabs;

  /**
   * The width the strip was last given by hand, kept here rather than in the
   * config so it belongs to this account for this run of the app and is gone by
   * the next one. `null` leaves the width to the setting.
   */
  verticalTabsWidth: VerticalTabsSessionWidth | null = null;

  desktopSourcesWindow: BrowserWindow | null = null;

  constructor(accountConfig: AccountConfig) {
    this.accountId = accountConfig.id;

    this.session = session.fromPartition(`persist:${accountConfig.id}`);

    this.registerSessionPermissionsRequestsHandler();

    this.registerSessionPermissionsCheckHandler();

    this.registerSessionDisplayMediaRequestHandler();

    blocker.setupSession(this.session);

    const extensionsLoaded = extensions.setupSession(this.session).catch((error: unknown) => {
      log.error("Failed to set up extensions", { error: serializeError(error) });
    });

    this.setSpellCheckerLanguages();

    this.gmail = new Gmail({
      accountId: accountConfig.id,
      session: this.session,
      unreadCountEnabled: accountConfig.gmail.unreadBadge,
      unifiedInboxEnabled: accountConfig.gmail.unifiedInbox,
      delegatedAccountId: accountConfig.gmail.delegatedAccountId,
      extensionsLoaded,
    });

    this.tabs = new Tabs(accountConfig.id, this.gmail);

    this.tabs.restoreSavedTabs(accountConfig.workspaceApps.savedTabs);

    this.session.on("will-download", this.handleWillDownload);
  }

  private handleWillDownload = (
    _event: Electron.Event,
    _item: Electron.DownloadItem,
    webContents: WebContents,
  ) => {
    this.tabs.closeTabOpenedForDownload(webContents);
  };

  destroy() {
    this.session.off("will-download", this.handleWillDownload);

    this.session.setPermissionRequestHandler(null);

    this.session.setPermissionCheckHandler(null);

    this.session.setDisplayMediaRequestHandler(null);

    blocker.teardownSession(this.session);

    extensions.teardownSession(this.session);
  }

  setSpellCheckerLanguages() {
    if (platform.isMacOS) {
      return;
    }

    const locale = app.getLocale();

    const additionalLanguages = config.get("spellchecker.languages");

    try {
      this.session.setSpellCheckerLanguages([...new Set([locale, ...additionalLanguages])]);

      return;
    } catch {
      // Electron throws on a code it has no dictionary for, such as the locale
      // `ja`, and then writes nothing at all, so each code is tried on its own.
    }

    const isSupported = (language: string) => {
      try {
        this.session.setSpellCheckerLanguages([language]);

        return true;
      } catch (error) {
        log.warn("Dropped an unsupported spellchecker language", {
          language,
          error: serializeError(error),
        });

        return false;
      }
    };

    // The default session holds whatever Chromium chose, untouched, because
    // Meru never writes its languages.
    const systemLanguages = isSupported(locale)
      ? [locale]
      : session.defaultSession.getSpellCheckerLanguages();

    this.session.setSpellCheckerLanguages([
      ...new Set([...systemLanguages, ...additionalLanguages.filter(isSupported)]),
    ]);
  }

  private registerSessionPermissionsRequestsHandler() {
    this.session.setPermissionRequestHandler((_webContents, permission, callback, details) => {
      if (isPermissionSuspended(permission)) {
        callback(false);

        return;
      }

      // Extensions are loaded deliberately, but their pages still only get what
      // a curated extension has business asking for — copying a password, a
      // notification. Anything else, the microphone and camera above all, meets
      // the same refusal as anywhere: manifest permissions don't gate these
      // requests, and 1Password's own pages are framable by any page in the
      // session
      if (extensions.isLoadedExtensionUrl(this.session, details.requestingUrl)) {
        callback(EXTENSION_PAGE_PERMISSIONS.has(permission));

        return;
      }

      switch (permission) {
        case "clipboard-read":
        case "clipboard-sanitized-write":
        case "display-capture":
        case "fullscreen":
        case "media":
        case "speaker-selection": {
          callback(true);
          break;
        }
        case "notifications": {
          callback(areWorkspaceAppNotificationsAllowed());
          break;
        }
        default: {
          callback(false);
        }
      }
    });
  }

  private registerSessionPermissionsCheckHandler() {
    this.session.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
      if (isPermissionSuspended(permission)) {
        return false;
      }

      // The same carve-out the request handler makes, because the two answers
      // have to agree: answered here from the workspace-app setting, an
      // extension page would be told its `requestPermission()` was granted
      // while `Notification.permission` read denied and every notification it
      // posted was dropped
      if (extensions.isLoadedExtensionUrl(this.session, requestingOrigin)) {
        return EXTENSION_PAGE_PERMISSIONS.has(permission);
      }

      if (permission === "notifications") {
        return areWorkspaceAppNotificationsAllowed();
      }

      return true;
    });
  }

  private findGoogleMeetParentWindow() {
    for (const windowedWorkspaceApp of WorkspaceApp.getAccountWindowedInstances(this.accountId)) {
      if (windowedWorkspaceApp.view.webContents.getURL().startsWith(GOOGLE_MEET_URL)) {
        return windowedWorkspaceApp.window;
      }
    }

    const hasEmbeddedGoogleMeetTab = this.tabs.tabs.some(
      (tab) =>
        tab instanceof WorkspaceApp &&
        !tab.isWindowed &&
        tab.view.webContents.getURL().startsWith(GOOGLE_MEET_URL),
    );

    if (hasEmbeddedGoogleMeetTab) {
      return main.window;
    }
  }

  private registerSessionDisplayMediaRequestHandler() {
    this.session.setDisplayMediaRequestHandler(
      async (_request, callback) => {
        // A second picker would answer neither request reliably, so the open
        // one is surfaced and keeps the request it was opened for
        if (this.desktopSourcesWindow) {
          this.desktopSourcesWindow.focus();

          callback(null);

          return;
        }

        const googleMeetParentWindow = this.findGoogleMeetParentWindow();

        if (!googleMeetParentWindow) {
          callback(null);

          return;
        }

        const desktopSourcesWindow = createBrowserWindow({
          title: getDesktopSourcesWindowTitle(),
          parent: googleMeetParentWindow,
          width: 576,
          height: 512,
          resizable: false,
          autoHideMenuBar: true,
          webPreferences: {
            preload: getPreloadPath("renderer"),
          },
        });

        this.desktopSourcesWindow = desktopSourcesWindow;

        const desktopSourcesWebContents = desktopSourcesWindow.webContents;

        const windowEvent = "closed";

        const ipcEvent = "desktopSources.select";

        // `ipcMain` hears every window, including other accounts' pickers
        const ipcListener = (event: IpcMainEvent, desktopSource: SelectedDesktopSource) => {
          if (event.sender !== desktopSourcesWebContents) {
            return;
          }

          ipcMain.removeListener(ipcEvent, ipcListener);

          desktopSourcesWindow.removeListener(windowEvent, windowListener);

          this.desktopSourcesWindow = null;

          callback({ video: desktopSource });

          desktopSourcesWindow.destroy();
        };

        const windowListener = () => {
          ipcMain.removeListener(ipcEvent, ipcListener);

          this.desktopSourcesWindow = null;

          callback(null);

          desktopSourcesWindow.destroy();
        };

        ipcMain.on(ipcEvent, ipcListener);

        desktopSourcesWindow.once(windowEvent, windowListener);

        loadRenderer(desktopSourcesWindow, {
          page: "desktop-sources",
        });
      },
      { useSystemPicker: config.get("screenShare.useSystemPicker") },
    );
  }
}
