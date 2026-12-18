import { homedir } from "node:os";
import path from "node:path";

import {
  SETTINGS_CALLS,
  SETTINGS_CHANNELS,
  SETTINGS_STATE,
} from "#contract/settings.ts";
import type { SettingsState } from "#contract/settings.ts";
import type { BrowsingDataKinds } from "#core/browsing-data.ts";
import type { Log } from "#core/log.ts";
import type { Platform } from "#core/platform.ts";
import { windowControlsColors } from "#core/shell-grey.ts";
import type { createAppLifecycle } from "#platform/app.ts";
import type { Clipboard } from "#platform/clipboard.ts";
import type { ContextMenus } from "#platform/context-menu.ts";
import type { Displays } from "#platform/displays.ts";
import type { DownloadFiles } from "#platform/downloads.ts";
import type { Ipc } from "#platform/ipc.ts";
import type { SystemBrowser } from "#platform/system-browser.ts";
import { createSystemInfo } from "#platform/system-info.ts";
import { createTextFile } from "#platform/text-file.ts";
import type { TextFile } from "#platform/text-file.ts";
import type { Theme } from "#platform/theme.ts";
import { createWindowFactory } from "#platform/window.ts";

import { createAboutPage } from "../about-page.ts";
import { createAdvancedPage } from "../advanced-page.ts";
import { serveContract } from "../contract-ipc.ts";
import type { createDoNotDisturb } from "../do-not-disturb.ts";
import type { Entitlement } from "../entitlement.ts";
import { createGeneralPage } from "../general-page.ts";
import type { KeymapService } from "../keymap.ts";
import type { Language } from "../language.ts";
import type { LicenseRequests } from "../license-requests.ts";
import type { MailPoller } from "../mail.ts";
import type { MenuKeys } from "../menu-keys.ts";
import type { Profiles } from "../profiles.ts";
import { createReleases } from "../releases.ts";
import { createRemoveProfile } from "../remove-profile.ts";
import { RESET_MARKER, createResetMeru } from "../reset-meru.ts";
import type { SenderRegistry } from "../senders.ts";
import {
  onSettingsStateChange,
  readSettingsState,
  settingsHandlers,
} from "../settings-contract.ts";
import { createSettingsPages } from "../settings-pages.ts";
import { createSettingsWindow } from "../settings-window.ts";
import type { SettingsStore } from "../settings.ts";
import { createRendererRecovery } from "../shell-recovery.ts";
import { createShortcutEditor } from "../shortcut-editor.ts";
import { readShortcuts, shortcutsEditing } from "../shortcuts-page.ts";
import type { SoundOutput } from "../sounds.ts";
import type { Spellcheck } from "../spellcheck.ts";
import type { TrustedSites } from "../trusted-sites.ts";
import type { Updates } from "../updates.ts";
import { createUserStylesFile, userStylesPath } from "../user-styles.ts";
import { openingOptions } from "../windows.ts";
import {
  appRelaunch,
  folderPicker,
  pathOpener,
  saveFilePicker,
  releasesSource,
  systemLoginItem,
  systemMailHandler,
  windowControlsOfRecorder,
} from "./test-build.ts";

/** As the approved prototype draws it. */
const SETTINGS_SIZE = { width: 800, height: 600 };

/**
 * The Settings window, opened by the `app.settings` command, and the
 * contract its page reads and writes the app's settings and Do Not Disturb
 * through.
 */
export const wireSettingsWindow = ({
  menuKeys,
  platform,
  downloadFiles,
  isMacOS,
  background,
  lifecycle,
  contextMenus,
  displays,
  theme,
  url,
  origin,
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
  deleteBrowsingData,
  hardwareAccelerationAtLaunch,
  windowControls,
  settingsFile,
  signIn,
  contactSupport,
  trustedSites,
  entitlement,
  licenseRequests,
  systemBrowser,
  clipboard,
  updates,
  keymap,
  logs,
  log,
}: {
  /** F10 and a tap of Alt, for the Menu button. */
  menuKeys: MenuKeys;
  platform: Platform;
  /** The log, which Export logs… copies. */
  logs: { copyTo: (destination: string) => Promise<void> };
  /** Each command's key, which the Shortcuts page lists and changes. */
  keymap: KeymapService;
  /** The downloads' own, for the folder they are saved to. */
  downloadFiles: Pick<DownloadFiles, "systemFolder" | "usable">;
  isMacOS: boolean;
  background: boolean;
  lifecycle: ReturnType<typeof createAppLifecycle>;
  contextMenus: ContextMenus;
  displays: Displays;
  theme: Theme;
  /** The Settings page, its language named in the query. */
  url: () => string;
  origin: string;
  language: Language;
  /** None on macOS, which checks spelling with its own. */
  spellcheck: Spellcheck | undefined;
  ipc: Ipc;
  senders: SenderRegistry;
  settings: SettingsStore;
  profiles: Profiles;
  /** Adds a profile and selects it, as every other way to add one does. */
  addProfile: () => Promise<string | undefined>;
  mail: MailPoller;
  doNotDisturb: ReturnType<typeof createDoNotDisturb>;
  sound: Pick<SoundOutput, "play">;
  showTestNotification: (profileId: string | undefined) => void;
  deleteBrowsingData: (
    profileId: string,
    kinds: BrowsingDataKinds
  ) => Promise<void>;
  /** Whether this run started with hardware acceleration. */
  hardwareAccelerationAtLaunch: boolean;
  /** Linux's window controls as this run decided them; `null` elsewhere. */
  windowControls: SettingsState["windowControls"];
  settingsFile: TextFile;
  signIn: (profileId: string) => Promise<void>;
  contactSupport: () => Promise<void>;
  trustedSites: TrustedSites;
  entitlement: Entitlement;
  /** The one license request out, shared with every surface that sends one. */
  licenseRequests: LicenseRequests;
  /** Meru's own links' browser, for Meru Pro's page. */
  systemBrowser: SystemBrowser;
  /** For the About page's Copy. */
  clipboard: Clipboard;
  /** Where updating stands, for the About page. */
  updates: Updates;
  log: Log;
}) => {
  const windows = createWindowFactory(contextMenus);
  const pages = createSettingsPages();
  // One for the Advanced page and the user styles, since the test build's
  // records its paths on a global, which a second one would replace.
  const opener = pathOpener();
  const userStyles = createUserStylesFile({
    file: createTextFile(userStylesPath(lifecycle.userDataPath)),
    opener,
    allowed: () => entitlement.can("userStyles"),
    log,
  });

  // No profile tints Settings, which is the whole app's.
  const frameColors = () =>
    windowControlsColors(theme.isDark(), undefined, theme.contrastColors());
  const controlsPainted = windowControlsOfRecorder();

  const settingsWindow = createSettingsWindow({
    create: () => {
      const colors = frameColors();
      const window = windows.create({
        ...openingOptions({
          displays,
          saved: undefined,
          defaultSize: SETTINGS_SIZE,
          minimumSize: SETTINGS_SIZE,
          title: lifecycle.name,
          platform,
          backgroundColor: colors.color,
          overlay: colors,
          // Decided for the run on Linux alone; elsewhere always drawn.
          windowControls: windowControls?.shown ?? true,
        }),
        preloadPath: path.join(import.meta.dirname, "preload-settings.cjs"),
        contentUrl: url(),
        isShellDocument: () => false,
      });

      if (!isMacOS) {
        controlsPainted?.(window.host.hostId, colors);
      }

      return window;
    },
    url,
    background,
    register: (webContentsId) =>
      senders.register(webContentsId, { role: "settings" }),
    prepare: (window) => {
      pages.reset();
      void userStyles.refresh();
      shortcutEditor.follow(window);
      createRendererRecovery({
        window,
        renderer: "settings",
        now: Date.now,
        giveUp: window.destroy,
        log,
      });
    },
    log,
  });

  const settingsHostId = () => settingsWindow.current()?.host.hostId;
  const applicationMenu = {
    requests: () => menuKeys.requests(settingsHostId()),
    window: settingsWindow.current,
  };

  menuKeys.serve((windowId) => windowId === settingsHostId());

  const picker = folderPicker();
  // The General page and the reset share one login item because the test
  // build's records its calls on a global, which a second one would replace.
  const loginItem = systemLoginItem();
  const general = createGeneralPage({
    platform,
    loginItem,
    mailHandler: systemMailHandler(platform),
    settings,
    files: downloadFiles,
    home: homedir(),
    // As a sheet on the Settings window, which asked.
    pickFolder: (defaultPath) => {
      const window = settingsWindow.current();

      return window
        ? picker.pick(window, defaultPath)
        : Promise.reject(new Error("The Settings window is not open"));
    },
    language,
    spellcheck,
    log,
  });

  // The system holds both answers, which a person changes outside Meru.
  void general.readEmailLinks();
  settingsWindow.onFocusChange(() => {
    if (settingsWindow.isFocused()) {
      void general.readEmailLinks();
      general.readOpenAtLogin();
    }
  });

  // Changed outside Meru, it is looked at again as Settings comes forward.
  settingsWindow.onFocusChange(() => {
    if (settingsWindow.isFocused()) {
      void userStyles.refresh();
    }
  });
  entitlement.onChange(() => {
    void userStyles.refresh();
  });

  const saveFile = saveFilePicker();
  const advanced = createAdvancedPage({
    hardwareAccelerationAtLaunch,
    settingsFile,
    settings,
    opener,
    profiles,
    deleteBrowsingData,
    logs,
    // As a sheet on the Settings window, which asked.
    pickSaveFile: (defaultPath) => {
      const window = settingsWindow.current();

      return window
        ? saveFile.pick(window, defaultPath)
        : Promise.reject(new Error("The Settings window is not open"));
    },
    downloadsFolder: downloadFiles.systemFolder,
    productName: lifecycle.name,
    now: () => new Date(),
    log,
  });

  const resetMeru = createResetMeru({
    // As a sheet on the Settings window, which asked.
    confirm: (confirmation) => {
      const window = settingsWindow.current();

      return window
        ? window.confirm(confirmation)
        : Promise.reject(new Error("The Settings window is not open"));
    },
    hasLicense: () => entitlement.snapshot().licenseKey !== null,
    removeLicense: entitlement.removeLicense,
    // Linux has none.
    turnOffOpenAtLogin: () => {
      if (platform !== "linux") {
        loginItem.set(false);
      }
    },
    writeMarker: () =>
      createTextFile(path.join(lifecycle.userDataPath, RESET_MARKER)).write(""),
    relaunch: appRelaunch(lifecycle),
    log,
  });

  const about = createAboutPage({
    platform,
    system: createSystemInfo(),
    clipboard,
  });

  const shortcutEditor = createShortcutEditor({
    platform,
    keymap,
    can: entitlement.can,
    ignoreMenuShortcuts: (ignore) => {
      settingsWindow.current()?.setIgnoreMenuShortcuts(ignore);
    },
  });
  const shortcuts = () =>
    readShortcuts(
      platform,
      lifecycle.name,
      keymap.commands(),
      shortcutsEditing(
        keymap,
        shortcutEditor.recording(),
        entitlement.can("shortcutCustomization")
      )
    );

  const releases = createReleases({
    source: releasesSource(),
    log,
  });

  profiles.onChange(() => {
    pages.follow(profiles.get().profiles.map((profile) => profile.id));
  });

  theme.onChange(() => {
    const window = settingsWindow.current();
    const colors = frameColors();

    window?.setBackgroundColor(colors.color);

    if (window && !isMacOS) {
      window.setWindowControlsColors(colors);
      controlsPainted?.(window.host.hostId, colors);
    }
  });

  serveContract({
    ipc,
    senders,
    role: "settings",
    surface: "Settings window",
    origin,
    calls: SETTINGS_CALLS,
    slices: SETTINGS_STATE,
    channels: SETTINGS_CHANNELS,
    handlers: settingsHandlers({
      applicationMenu,
      settings,
      profiles,
      addProfile,
      mail,
      doNotDisturb,
      language,
      sound,
      pages,
      showTestNotification,
      deleteBrowsingData,
      signIn,
      contactSupport,
      general,
      trustedSites,
      advanced,
      about,
      updates,
      releases,
      shortcuts,
      windowControls,
      shortcutEditor,
      entitlement,
      licenseRequests,
      systemBrowser,
      userStyles,
      resetMeru,
      // The system's confirmation shows as a sheet on the window that asked.
      removeProfile: async (profileId) => {
        const window = settingsWindow.current();

        if (window) {
          await createRemoveProfile({ profiles, window, log })(profileId);
        }
      },
    }),
    state: {
      read: () =>
        readSettingsState({
          applicationMenu,
          settings,
          profiles,
          mail,
          doNotDisturb,
          pages,
          general,
          language,
          trustedSites,
          advanced,
          about,
          updates,
          shortcuts,
          entitlement,
          licenseRequests,
          userStyles,
          windowControls,
        }),
      onChange: (listener) => {
        onSettingsStateChange(
          {
            settings,
            profiles,
            mail,
            pages,
            general,
            language,
            entitlement,
            licenseRequests,
            updates,
            userStyles,
          },
          listener
        );
        keymap.onChange(listener);
        shortcutEditor.onChange(listener);
        menuKeys.onChange(listener);
      },
    },
    log,
  });

  return {
    openSettings: settingsWindow.open,
    settingsFocused: settingsWindow.isFocused,
    onSettingsFocusChange: settingsWindow.onFocusChange,
    settingsPages: pages,
    /** The version and operating system the About page shows. */
    about: about.read,
  };
};
