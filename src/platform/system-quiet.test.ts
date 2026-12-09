import { delay } from "es-toolkit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { QUIET_READ_MS, createSystemQuiet } from "./system-quiet.ts";
import type { CommandRunner } from "./system-quiet.ts";

/** A runner that answers every program with `answer`, and records what it ran. */
const fakeRunner = (answer: () => Promise<string>) => {
  const ran: { file: string; args: readonly string[]; timeout: number }[] = [];
  const runner: CommandRunner = {
    run: (file, args, timeout) => {
      ran.push({ file, args, timeout });

      return answer();
    },
  };

  return { runner, ran };
};

const readWith = (answer: () => Promise<string>) =>
  createSystemQuiet({
    platform: "linux",
    currentDesktop: "XFCE",
    runner: fakeRunner(answer).runner,
  })?.read();

const readOn = async (currentDesktop: string, output: string) => {
  const { runner, ran } = fakeRunner(() => Promise.resolve(output));
  const quiet = createSystemQuiet({
    platform: "linux",
    currentDesktop,
    runner,
  });

  return { reading: await quiet?.read(), ran, desktop: quiet?.desktop };
};

describe(createSystemQuiet, () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads GNOME's banners switch, off meaning Do Not Disturb, also on Ubuntu's GNOME", async () => {
    expect([
      await readOn("GNOME", "false\n"),
      await readOn("ubuntu:GNOME", "true\n"),
    ]).toStrictEqual([
      {
        desktop: "gnome",
        reading: { quiet: true },
        ran: [
          {
            file: "gsettings",
            args: ["get", "org.gnome.desktop.notifications", "show-banners"],
            timeout: QUIET_READ_MS,
          },
        ],
      },
      {
        desktop: "gnome",
        reading: { quiet: false },
        ran: [
          {
            file: "gsettings",
            args: ["get", "org.gnome.desktop.notifications", "show-banners"],
            timeout: QUIET_READ_MS,
          },
        ],
      },
    ]);
  });

  it("reads KDE's notification server's Inhibited property over D-Bus", async () => {
    const on = await readOn("KDE", "(<true>,)\n");
    const off = await readOn("KDE", "(<false>,)\n");

    expect([on.desktop, on.reading, off.reading, on.ran[0]]).toStrictEqual([
      "kde",
      { quiet: true },
      { quiet: false },
      {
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
        timeout: QUIET_READ_MS,
      },
    ]);
  });

  it("reads Xfce's notification daemon's do-not-disturb property", async () => {
    const on = await readOn("XFCE", "true\n");
    const off = await readOn("XFCE", "false\n");

    expect([on.desktop, on.reading, off.reading, on.ran[0]]).toStrictEqual([
      "xfce",
      { quiet: true },
      { quiet: false },
      {
        file: "xfconf-query",
        args: ["-c", "xfce4-notifyd", "-p", "/do-not-disturb"],
        timeout: QUIET_READ_MS,
      },
    ]);
  });

  it("reads nothing on another desktop, with none named, or on another system", () => {
    const { runner } = fakeRunner(() => Promise.resolve("false"));

    expect([
      createSystemQuiet({
        platform: "linux",
        currentDesktop: "X-Cinnamon",
        runner,
      }),
      createSystemQuiet({ platform: "linux", currentDesktop: "", runner }),
      createSystemQuiet({
        platform: "linux",
        currentDesktop: undefined,
        runner,
      }),
      createSystemQuiet({
        platform: "darwin",
        currentDesktop: "GNOME",
        runner,
      }),
      createSystemQuiet({ platform: "win32", currentDesktop: "KDE", runner }),
    ]).toStrictEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it("reads as not quiet, with why, when the tool is missing, fails or answers what it does not know", async () => {
    expect([
      await readWith(() =>
        Promise.reject(
          Object.assign(new Error("spawn xfconf-query ENOENT"), {
            code: "ENOENT",
          })
        )
      ),
      await readWith(() =>
        Promise.reject(Object.assign(new Error("Command failed"), { code: 1 }))
      ),
      await readWith(() =>
        Promise.reject(
          Object.assign(new Error("Command failed"), {
            killed: true,
            signal: "SIGTERM",
          })
        )
      ),
      await readWith(() => Promise.resolve("")),
    ]).toStrictEqual([
      { quiet: false, failure: "missing" },
      { quiet: false, failure: "failed" },
      { quiet: false, failure: "timeout" },
      { quiet: false, failure: "unexpected" },
    ]);
  });

  it("reads as not quiet once the read takes longer than its limit, whatever the tool does", async () => {
    vi.useFakeTimers();

    const quiet = createSystemQuiet({
      platform: "linux",
      currentDesktop: "GNOME",
      runner: fakeRunner(async () => {
        await delay(10_000);

        return "false";
      }).runner,
    });
    let reading: unknown;

    void quiet?.read().then((read) => {
      reading = read;

      return read;
    });
    await vi.advanceTimersByTimeAsync(QUIET_READ_MS - 1);

    const before = reading;

    await vi.advanceTimersByTimeAsync(1);

    expect([before, reading]).toStrictEqual([
      undefined,
      { quiet: false, failure: "timeout" },
    ]);
  });
});
