import { describe, expect, it } from "vitest";

import type { CommandRunner } from "./command-runner.ts";
import {
  SIGNAL_READ_MS,
  readWindowControlsSignals,
} from "./window-controls-signals.ts";

/** Answers each program by its name and first argument, failing as missing otherwise. */
const fakeRunner = (answers: Record<string, string>) => {
  const ran: string[] = [];
  const timeouts = new Set<number>();
  const runner: CommandRunner = {
    run: (file, args, timeout) => {
      ran.push(`${file} ${args.join(" ")}`);
      timeouts.add(timeout);

      const answer = answers[`${file} ${args[0]}`];

      return answer === undefined
        ? Promise.reject(
            Object.assign(new Error("missing"), { code: "ENOENT" })
          )
        : Promise.resolve(answer);
    },
  };

  return { runner, ran, timeouts };
};

const files = (contents: Record<string, string>) => (file: string) =>
  Promise.resolve(contents[file]);

describe(readWindowControlsSignals, () => {
  it("names the X11 window manager through xprop and takes GNOME's layout from gsettings, each given the same short time", async () => {
    const { runner, timeouts } = fakeRunner({
      "xprop -root": "_NET_SUPPORTING_WM_CHECK: window id # 0x200005\n",
      "xprop -id": '_NET_WM_NAME = "i3"\n',
      "gsettings get": "'appmenu:close'\n",
    });

    await expect(
      readWindowControlsSignals({
        env: { DISPLAY: ":0", XDG_CURRENT_DESKTOP: "ubuntu:GNOME" },
        runner,
        readText: files({}),
        home: "/home/a",
      })
    ).resolves.toStrictEqual({
      windowManager: "i3",
      desktops: ["ubuntu", "GNOME"],
      tilingSocket: false,
      buttonLayout: "appmenu:close",
    });
    expect([...timeouts]).toStrictEqual([SIGNAL_READ_MS]);
  });

  it("asks xprop nothing without an X display, and reads sway's socket and session name", async () => {
    const { runner, ran } = fakeRunner({});

    await expect(
      readWindowControlsSignals({
        env: {
          SWAYSOCK: "/run/user/1000/sway-ipc.sock",
          DESKTOP_SESSION: "sway",
        },
        runner,
        readText: files({}),
        home: "/home/a",
      })
    ).resolves.toStrictEqual({
      windowManager: undefined,
      desktops: ["sway"],
      tilingSocket: true,
      buttonLayout: undefined,
    });
    expect(ran).toStrictEqual([
      "gsettings get org.gnome.desktop.wm.preferences button-layout",
    ]);
  });

  it("falls back from a missing gsettings to the first GTK settings.ini that sets a layout", async () => {
    const { runner } = fakeRunner({});

    const signals = await readWindowControlsSignals({
      env: {},
      runner,
      readText: files({
        "/home/a/.config/gtk-3.0/settings.ini":
          "[Settings]\ngtk-theme-name=Adwaita\n",
        "/etc/gtk-3.0/settings.ini": "[Settings]\ngtk-decoration-layout=:\n",
        "/etc/gtk-4.0/settings.ini":
          "[Settings]\ngtk-decoration-layout=close:\n",
      }),
      home: "/home/a",
    });

    expect(signals.buttonLayout).toBe(":");
  });

  it("takes an xprop that names no manager as no name", async () => {
    const { runner } = fakeRunner({
      "xprop -root": "_NET_SUPPORTING_WM_CHECK:  not found.\n",
    });

    const signals = await readWindowControlsSignals({
      env: { DISPLAY: ":99" },
      runner,
      readText: files({}),
      home: "/home/a",
    });

    expect(signals.windowManager).toBeUndefined();
  });
});
