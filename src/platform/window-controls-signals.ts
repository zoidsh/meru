import { homedir } from "node:os";
import path from "node:path";

import {
  decorationLayoutOf,
  gsettingsStringOf,
  supportingWindowOf,
  windowManagerNameOf,
} from "#core/window-controls.ts";
import type { WindowControlsSignals } from "#core/window-controls.ts";

import { createCommandRunner } from "./command-runner.ts";
import type { CommandRunner } from "./command-runner.ts";
import { createTextFile } from "./text-file.ts";

/**
 * The longest a desktop's answer may take; the main window waits on it, and
 * one that fails or is late says nothing.
 */
export const SIGNAL_READ_MS = 1000;

type Environment = Readonly<Record<string, string | undefined>>;

/** What a program printed, or nothing where it failed or ran late. */
const answerOf = (
  runner: CommandRunner,
  file: string,
  args: readonly string[]
) => runner.run(file, args, SIGNAL_READ_MS).catch(() => "");

/** The X11 window manager's name, or nothing without an X display. */
const readWindowManager = async (
  env: Environment,
  runner: CommandRunner
): Promise<string | undefined> => {
  // `xprop` finds its server through `DISPLAY`, so without one it can only fail.
  if (!env.DISPLAY) {
    return;
  }

  const id = supportingWindowOf(
    await answerOf(runner, "xprop", [
      "-root",
      "-notype",
      "_NET_SUPPORTING_WM_CHECK",
    ])
  );

  return id === undefined
    ? id
    : windowManagerNameOf(
        await answerOf(runner, "xprop", ["-id", id, "-notype", "_NET_WM_NAME"])
      );
};

/** GNOME's button layout, else the first GTK `settings.ini` that sets one. */
const readButtonLayout = async (
  runner: CommandRunner,
  readText: (file: string) => Promise<string | undefined>,
  home: string
): Promise<string | undefined> => {
  const fromGsettings = gsettingsStringOf(
    await answerOf(runner, "gsettings", [
      "get",
      "org.gnome.desktop.wm.preferences",
      "button-layout",
    ])
  );

  if (fromGsettings !== undefined) {
    return fromGsettings;
  }

  for (const file of [
    path.join(home, ".config", "gtk-3.0", "settings.ini"),
    path.join(home, ".config", "gtk-4.0", "settings.ini"),
    "/etc/gtk-3.0/settings.ini",
    "/etc/gtk-4.0/settings.ini",
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- the first that sets one wins
    const text = await readText(file).catch(() => "");
    const layout = decorationLayoutOf(text ?? "");

    if (layout !== undefined) {
      return layout;
    }
  }
};

/** What the Linux desktop says of its window manager and button layout. */
export const readWindowControlsSignals = async ({
  env = process.env,
  runner = createCommandRunner(),
  readText = (file) => createTextFile(file).read(),
  home = homedir(),
}: {
  env?: Environment;
  runner?: CommandRunner;
  readText?: (file: string) => Promise<string | undefined>;
  home?: string;
} = {}): Promise<WindowControlsSignals> => {
  const [windowManager, buttonLayout] = await Promise.all([
    readWindowManager(env, runner),
    readButtonLayout(runner, readText, home),
  ]);

  return {
    windowManager,
    desktops: [
      ...(env.XDG_CURRENT_DESKTOP?.split(":").filter(Boolean) ?? []),
      ...(env.DESKTOP_SESSION ? [env.DESKTOP_SESSION] : []),
    ],
    tilingSocket: Boolean(
      env.SWAYSOCK || env.HYPRLAND_INSTANCE_SIGNATURE || env.I3SOCK
    ),
    buttonLayout,
  };
};
