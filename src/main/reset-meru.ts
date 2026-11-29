import path from "node:path";

import { t } from "@lingui/core/macro";

import type { ResetOutcome } from "#contract/settings.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import type { UserDataFiles } from "#platform/user-data-files.ts";
import type { Confirmation } from "#platform/window.ts";

import { LOG_FILE } from "./logger.ts";
import { SENDER_ICONS_FOLDER } from "./sender-icons.ts";
import { SETTINGS_FILE_NAME } from "./settings.ts";
import { STATE_FILE_NAME } from "./state-store.ts";
import { USER_STYLES_FILE_NAME } from "./user-styles.ts";

/** Left in the user data folder by a reset, for the next launch to wipe it. */
export const RESET_MARKER = "reset-pending";

/**
 * What a reset deletes from the user data folder. `entitlement.json` stays,
 * as do Chromium's caches and its own files, which hold nothing of the
 * person's, and the downloads, which are the person's own.
 */
const WIPED = [
  // Every profile's session: cookies, storage, cache and spelling words, of
  // listed and unlisted profiles alike.
  "Partitions",
  STATE_FILE_NAME,
  SETTINGS_FILE_NAME,
  USER_STYLES_FILE_NAME,
  // The icons of the domains the person's mail came from.
  SENDER_ICONS_FOLDER,
  path.dirname(LOG_FILE),
  // The default session's, which the shell, Settings and the overlay's
  // documents load in: whatever a page of ours can write there, and the
  // zoom of each of Meru's own pages, which Chromium keeps in `Preferences`.
  "Preferences",
  "Local Storage",
  "Session Storage",
  "IndexedDB",
  "WebStorage",
  "Cookies",
  "Cookies-journal",
  "Network",
  "Network Persistent State",
  "DIPS",
  "DIPS-wal",
  "DIPS-journal",
  "Trust Tokens",
  "Trust Tokens-journal",
  "Shared Dictionary",
  "blob_storage",
];

const isWiped = (name: string) =>
  WIPED.includes(name) ||
  WIPED.some((wiped) => name === `${wiped}.tmp`) ||
  // A store set aside as unreadable, `<store>.corrupt-<ms>.json`.
  name.includes(".corrupt-");

interface Failure {
  path: string;
  error: unknown;
}

/**
 * Removes `target`; where that fails, as for a file another process still
 * holds, removes what a folder holds one by one, so one held file keeps
 * itself alone. A link is never followed, so nothing it points to outside
 * the folder is touched. Answers what stayed.
 */
const removeAll = (
  files: UserDataFiles,
  target: string,
  folder: boolean
): Failure[] => {
  try {
    files.remove(target);

    return [];
  } catch (error) {
    if (!folder) {
      return [{ path: target, error }];
    }

    let entries: ReturnType<UserDataFiles["list"]>;

    try {
      entries = files.list(target);
    } catch {
      return [{ path: target, error }];
    }

    const left = entries.flatMap((entry) =>
      removeAll(files, path.join(target, entry.name), entry.folder)
    );

    if (left.length > 0) {
      return left;
    }

    try {
      files.remove(target);

      return [];
    } catch (error_) {
      return [{ path: target, error: error_ }];
    }
  }
};

export const resetConfirmation = (licensed: boolean): Confirmation => {
  const detail = t({
    message:
      "You'll be signed out of every profile and lose all your settings. This can't be undone.",
    comment: "Explanation in the dialog that confirms resetting Meru",
  });

  return {
    message: t({
      message: "Reset Meru?",
      comment:
        "Question in the dialog that confirms resetting Meru, which signs out of every profile and deletes all its settings and data",
    }),
    detail: licensed
      ? `${detail}\n\n${t({
          message:
            "This also removes your Meru Pro license from this device. You can activate it again with your key.",
          comment:
            "Second paragraph of the dialog that confirms resetting Meru, shown while a Meru Pro license is stored",
        })}`
      : detail,
    confirmLabel: t({
      message: "Reset",
      comment:
        "Button in the dialog that confirms resetting Meru, which erases its settings and data",
    }),
    cancelLabel: t({
      message: "Cancel",
      comment:
        "Button in the dialog that confirms resetting Meru, which keeps everything as it is",
    }),
  };
};

export interface ResetMeruDeps {
  /** The system's alert, as a sheet on the window that asked. */
  confirm: (confirmation: Confirmation) => Promise<boolean>;
  hasLicense: () => boolean;
  /** Answers whether the license is gone from the file. */
  removeLicense: () => Promise<boolean>;
  /**
   * The system holds Open at login, not `settings.json`, so the next launch
   * would not turn it off as it does every setting.
   */
  turnOffOpenAtLogin: () => void;
  writeMarker: () => Promise<void>;
  /** Quits, and starts Meru again once this run has exited. */
  relaunch: () => void;
  log: Log;
}

/**
 * Asks, then removes the license, turns Open at login off and leaves the
 * marker for the next launch, which wipes the rest, and relaunches. Nothing
 * else is deleted while Meru runs, so no store or session writes itself back
 * at quit. Stops before the relaunch when the license or the marker could not
 * be written; a login item that will not turn off does not stop it.
 */
export const createResetMeru =
  ({
    confirm,
    hasLicense,
    removeLicense,
    turnOffOpenAtLogin,
    writeMarker,
    relaunch,
    log,
  }: ResetMeruDeps) =>
  async (): Promise<ResetOutcome> => {
    if (!(await confirm(resetConfirmation(hasLicense())))) {
      return "canceled";
    }

    log("meru-reset-confirmed");

    if (!(await removeLicense())) {
      log("meru-reset-failed", { step: "license" });

      return "failed";
    }

    // A login item left on is no reason to keep the person's data.
    try {
      turnOffOpenAtLogin();
    } catch (error) {
      log("meru-reset-login-item-failed", { code: scrub.code(error) });
    }

    try {
      await writeMarker();
    } catch (error) {
      log("meru-reset-failed", { step: "marker", code: scrub.code(error) });

      return "failed";
    }

    relaunch();

    return "resetting";
  };

/**
 * After a reset, before any store is read and before any session exists:
 * deletes every setting and all data of the person's in the user data
 * folder, as files, so nothing a session would write back is left. The marker
 * goes last, so a wipe cut short runs again; a file that will not go is
 * logged and the launch goes on. Without the marker, nothing.
 */
export const wipeAfterReset = ({
  userDataPath,
  files,
  log,
}: {
  userDataPath: string;
  files: UserDataFiles;
  log: Log;
}) => {
  const marker = path.join(userDataPath, RESET_MARKER);

  if (!files.exists(marker)) {
    return false;
  }

  const failures = files
    .list(userDataPath)
    .filter((entry) => isWiped(entry.name))
    .flatMap((entry) =>
      removeAll(files, path.join(userDataPath, entry.name), entry.folder)
    );

  failures.push(...removeAll(files, marker, false));

  log("meru-reset-wiped", { kept: failures.length });

  for (const failure of failures) {
    log("reset-delete-failed", {
      path: scrub.path(failure.path),
      code: scrub.code(failure.error),
    });
  }

  return true;
};
