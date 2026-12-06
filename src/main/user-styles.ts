import path from "node:path";

import type { UserStylesFileStatus } from "#contract/settings.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import type { PathOpener } from "#platform/path-opener.ts";
import type { TextFile } from "#platform/text-file.ts";

/** v3's name and place, in the user data folder, so an upgrade keeps it. */
export const USER_STYLES_FILE_NAME = "gmail-user-styles.css";

/** Past this, Settings warns that the file can slow Gmail down; it still applies. */
export const USER_STYLES_WARN_BYTES = 256 * 1024;

/** The one file every profile's Gmail takes. */
export const userStylesPath = (userDataPath: string) =>
  path.join(userDataPath, USER_STYLES_FILE_NAME);

export interface UserStylesDeps {
  /** The whole file, nothing when it is missing. */
  read: TextFile["read"];
  log: Log;
  /** Whether the run may apply them: `can("userStyles")`. */
  allowed?: () => boolean;
}

/**
 * The person's own CSS for Gmail's page, as the file holds it now: empty
 * when there is none or it cannot be read. Only the error's code is logged,
 * never the file's text or its path. Empty too, with the file not even read,
 * while the run may not apply them.
 */
export const createUserStyles =
  ({ read, log, allowed = () => true }: UserStylesDeps) =>
  async (): Promise<string> => {
    if (!allowed()) {
      return "";
    }

    let text: string | undefined;

    try {
      text = await read();
    } catch (error) {
      log("user-styles-read-failed", { code: scrub.code(error) });

      return "";
    }

    // Editors on Windows save a byte order mark, and the page would read it
    // as part of the first selector.
    return (text ?? "").replace(/^\uFEFF/u, "");
  };

export interface UserStylesFileDeps {
  file: Pick<TextFile, "path" | "status" | "createIfMissing">;
  opener: PathOpener;
  /** Whether the run may use them: `can("userStyles")`. */
  allowed: () => boolean;
  log: Log;
}

/**
 * What Settings does with the file: opens it in the system's editor or shows
 * it in the file manager, created empty first when missing, and tells where
 * it stands, from its size alone, never its text.
 */
export const createUserStylesFile = ({
  file,
  opener,
  allowed,
  log,
}: UserStylesFileDeps) => {
  let status: UserStylesFileStatus = "none";
  const listeners = new Set<() => void>();

  const look = async (): Promise<UserStylesFileStatus> => {
    if (!allowed()) {
      return "none";
    }

    const found = await file.status();

    switch (found.kind) {
      case "missing": {
        return "none";
      }
      case "unreadable": {
        return "unreadable";
      }
      default: {
        return found.size > USER_STYLES_WARN_BYTES ? "large" : "ok";
      }
    }
  };

  /** Looks at the file again, telling the listeners only of a change. */
  const refresh = async () => {
    const next = await look();

    if (next === status) {
      return;
    }

    status = next;

    for (const listener of listeners) {
      listener();
    }
  };

  const show = async (where: "editor" | "folder") => {
    await file.createIfMissing();

    if (where === "folder") {
      await opener.reveal(file.path);

      return true;
    }

    // A folder in the file's place would open in the file manager, and a
    // file Meru cannot read would open in no editor.
    const found = await file.status();

    if (found.kind !== "file") {
      log("user-styles-open-refused");

      return false;
    }

    await opener.open(file.path);

    return true;
  };

  return {
    /** `none` until the first look, and always without Meru Pro. */
    status: (): UserStylesFileStatus => (allowed() ? status : "none"),
    refresh,
    /** Throws without Meru Pro, creating, reading and opening nothing. */
    open: async (where: "editor" | "folder") => {
      if (!allowed()) {
        throw new Error("User styles need Meru Pro");
      }

      let opened: boolean;

      try {
        opened = await show(where);
      } catch (error) {
        log("user-styles-open-failed", { code: scrub.code(error) });
        opened = false;
      }

      await refresh();

      return { opened };
    },
    onChange: (listener: () => void) => {
      listeners.add(listener);
    },
  };
};

export type UserStylesFile = ReturnType<typeof createUserStylesFile>;
