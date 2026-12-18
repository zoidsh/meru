import { execFile } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { release } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { app, shell } from "electron";

import { startedExecutable } from "#core/executable.ts";
import type { Platform } from "#core/platform.ts";
import {
  choseMeru,
  defaultAppsUrl,
  MAILTO_PROG_ID,
  windowsLinkRegistration,
} from "#core/windows-mail-registry.ts";

const run = promisify(execFile);

const MAILTO = "mailto";

// The Settings window waits on it as it regains focus.
const REG_TIMEOUT = 5000;

const CHOICES_KEY = String.raw`HKEY_CURRENT_USER\Software\Microsoft\Windows\Shell\Associations\UrlAssociations`;

/** Whether the system sends email links to Meru, and where that is changed. */
export interface MailHandler {
  /** `false` where it only pretends, as every build but a release's does. */
  readonly real: boolean;
  isDefault: () => Promise<boolean>;
  /**
   * Makes Meru the handler, or gives the links back to another app. The
   * General page asks only where the system allows it: never on Windows, and
   * never to give them back on Linux.
   */
  set: (on: boolean) => void;
  /** Windows: Default apps, where Meru is chosen for email links. */
  openSettings: () => Promise<void>;
}

const regExe = () =>
  path.join(
    process.env.SystemRoot ?? process.env.windir ?? String.raw`C:\Windows`,
    "System32",
    "reg.exe"
  );

// `windowsHide`, so a console program run from a window app flashes no
// console window.
const reg = (args: string[]) =>
  run(regExe(), args, { timeout: REG_TIMEOUT, windowsHide: true });

/** `reg query` exits non-zero for a key that is not there. */
const queryChoice = async (scheme: string, subKey: string) => {
  try {
    const { stdout } = await reg([
      "query",
      [CHOICES_KEY, scheme, subKey].join("\\"),
      "/s",
    ]);

    return stdout;
  } catch {
    return "";
  }
};

/**
 * Whether the person chose Meru's class `progId` for `scheme` in Windows'
 * Default apps. Only that pick sends links to Meru; Electron's check there
 * looks at class keys Meru can write itself.
 */
export const windowsChoseMeru = async (scheme: string, progId: string) => {
  const [latest, legacy] = await Promise.all([
    queryChoice(scheme, "UserChoiceLatest"),
    queryChoice(scheme, "UserChoice"),
  ]);

  return choseMeru(progId, latest, legacy);
};

const executablePath = () => startedExecutable(process.env, process.execPath);

/**
 * Lets Default apps offer this executable for email and web links. Run at every
 * launch rather than once, so the keys follow the executable wherever it now
 * is. `reg import` reads a file with a byte order mark as UTF-16, so a path
 * in any script survives.
 */
export const registerWindowsMailHandler = async (userDataPath: string) => {
  const file = path.join(userDataPath, "mail-handler.reg");

  await writeFile(
    file,
    `\uFEFF${windowsLinkRegistration(executablePath())}`,
    "utf16le"
  );
  try {
    await reg(["import", file]);
  } finally {
    await rm(file, { force: true });
  }
};

/** A release's. */
export const createMailHandler = (platform: Platform): MailHandler => ({
  real: true,
  isDefault: () =>
    platform === "win32"
      ? windowsChoseMeru(MAILTO, MAILTO_PROG_ID)
      : Promise.resolve(app.isDefaultProtocolClient(MAILTO)),
  set: (on) => {
    if (on) {
      app.setAsDefaultProtocolClient(MAILTO);
    } else {
      app.removeAsDefaultProtocolClient(MAILTO);
    }
  },
  openSettings: async () => {
    await shell.openExternal(defaultAppsUrl(release()));
  },
});

/**
 * A development build's, held for the run alone, since Meru Dev claims no
 * scheme and must never take an installed Meru's place.
 */
export const createHeldMailHandler = (): MailHandler => {
  let on = false;

  return {
    real: false,
    isDefault: () => Promise.resolve(on),
    set: (next) => {
      on = next;
    },
    openSettings: () => Promise.resolve(),
  };
};

/** What the end-to-end build's stand-in was asked, and what it answers. */
export interface CapturedMailHandler {
  /** Whether it answers as a release's, as it does unless a test says not. */
  real: boolean;
  /** What `isDefault` answers, which a test sets as the system would. */
  isDefault: boolean;
  /** Each value it was asked to set, in order. */
  calls: boolean[];
  settingsOpened: number;
}

/**
 * The end-to-end build's, which never changes the machine's handler or opens
 * a settings pane: each call is kept on `meruTestMailHandler`, whose
 * `isDefault` a set turns as the system would. It answers as a release's,
 * so the suite sees the rows a person does, unless a test sets `real`.
 */
export const createCapturedMailHandler = (): MailHandler => {
  const captured: CapturedMailHandler = {
    real: true,
    isDefault: false,
    calls: [],
    settingsOpened: 0,
  };

  Reflect.set(globalThis, "meruTestMailHandler", captured);

  return {
    get real() {
      return captured.real;
    },
    isDefault: () => Promise.resolve(captured.isDefault),
    set: (on) => {
      captured.calls.push(on);
      captured.isDefault = on;
    },
    openSettings: () => {
      captured.settingsOpened += 1;

      return Promise.resolve();
    },
  };
};
