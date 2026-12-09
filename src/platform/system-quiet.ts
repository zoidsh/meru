import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { TimeoutError, withTimeout } from "es-toolkit";

const execFileAsync = promisify(execFile);

/** The longest a read may take before the sound plays as if nothing held it. */
export const QUIET_READ_MS = 500;

/** Runs a program by its name, never through a shell, and gives its output. */
export interface CommandRunner {
  /** Rejects when it cannot start, exits other than 0, or runs past `timeout`. */
  run: (
    file: string,
    args: readonly string[],
    timeout: number
  ) => Promise<string>;
}

export const createCommandRunner = (): CommandRunner => ({
  run: async (file, args, timeout) => {
    const { stdout } = await execFileAsync(file, args, {
      timeout,
      encoding: "utf-8",
    });

    return stdout;
  },
});

export type QuietDesktop = "gnome" | "kde" | "xfce";

export type QuietFailure = "missing" | "timeout" | "failed" | "unexpected";

export type QuietReading =
  | { quiet: boolean; failure?: undefined }
  | { quiet: false; failure: QuietFailure };

/** Whether the desktop holds notifications back, so Meru's own sound holds too. */
export interface SystemQuiet {
  desktop: QuietDesktop;
  /** Never rejects: a read that fails reads as not quiet, with why. */
  read: () => Promise<QuietReading>;
}

const READS: Record<
  QuietDesktop,
  { file: string; args: string[]; on: string; off: string }
> = {
  gnome: {
    file: "gsettings",
    args: ["get", "org.gnome.desktop.notifications", "show-banners"],
    on: "false",
    off: "true",
  },
  // GNOME Shell's server has no `Inhibited`, so each desktop is read its own way.
  kde: {
    file: "gdbus",
    args: [
      "call",
      "--session",
      "--dest",
      "org.freedesktop.Notifications",
      "--object-path",
      "/org/freedesktop/Notifications",
      "--method",
      "org.freedesktop.DBus.Properties.Get",
      "org.freedesktop.Notifications",
      "Inhibited",
    ],
    on: "(<true>,)",
    off: "(<false>,)",
  },
  xfce: {
    file: "xfconf-query",
    args: ["-c", "xfce4-notifyd", "-p", "/do-not-disturb"],
    on: "true",
    off: "false",
  },
};

/** The desktop `XDG_CURRENT_DESKTOP` names, a colon-separated list such as `ubuntu:GNOME`. */
export const quietDesktop = (
  currentDesktop: string | undefined
): QuietDesktop | undefined => {
  const names = currentDesktop?.split(":") ?? [];

  if (names.includes("GNOME")) {
    return "gnome";
  }

  if (names.includes("KDE")) {
    return "kde";
  }

  return names.includes("XFCE") ? "xfce" : undefined;
};

const failureOf = (error: unknown): QuietFailure => {
  if (error instanceof TimeoutError) {
    return "timeout";
  }

  if (error instanceof Error && "code" in error && error.code === "ENOENT") {
    return "missing";
  }

  // execFile's own limit kills the program and says so.
  if (error instanceof Error && "killed" in error && error.killed === true) {
    return "timeout";
  }

  return "failed";
};

/**
 * The Linux desktop's Do Not Disturb, read on each sound; none on any other
 * system, where the system silences its own notifications' sound, or on a
 * desktop it cannot read.
 */
export const createSystemQuiet = ({
  platform = process.platform,
  currentDesktop = process.env.XDG_CURRENT_DESKTOP,
  runner = createCommandRunner(),
}: {
  platform?: NodeJS.Platform;
  currentDesktop?: string | undefined;
  runner?: CommandRunner;
} = {}): SystemQuiet | undefined => {
  const desktop =
    platform === "linux" ? quietDesktop(currentDesktop) : undefined;

  if (!desktop) {
    return undefined;
  }

  const { file, args, on, off } = READS[desktop];

  return {
    desktop,
    read: async () => {
      try {
        const stdout = await withTimeout(
          () => runner.run(file, args, QUIET_READ_MS),
          QUIET_READ_MS
        );
        const output = stdout.trim();

        if (output === on || output === off) {
          return { quiet: output === on };
        }

        return { quiet: false, failure: "unexpected" };
      } catch (error) {
        return { quiet: false, failure: failureOf(error) };
      }
    },
  };
};
