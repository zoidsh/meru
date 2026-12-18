import { execFile } from "node:child_process";
import { readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { SWIPE_ADDON_FILE } from "#core/swipe-gesture.ts";

import { outDir, repositoryRoot } from "./bundles.ts";
import type { BuildTarget } from "./bundles.ts";

export const SWIPE_ADDON_SOURCE = path.join(
  repositoryRoot,
  "src",
  "platform",
  "swipe-gesture.mm"
);

/** Both architectures, so the x64 and arm64 apps pack the one file. */
export const SWIPE_ADDON_ARCHES = ["arm64", "x86_64"] as const;

const run = promisify(execFile);

const modifiedAt = async (file: string) => {
  try {
    const { mtimeMs } = await stat(file);

    return mtimeMs;
  } catch {
    return 0;
  }
};

/**
 * The running Node's own Node-API headers; `NAPI_VERSION` keeps the addon to
 * what Electron's Node has too.
 */
const nodeHeaders = () =>
  path.resolve(path.dirname(process.execPath), "..", "include", "node");

/**
 * Compiles the two-finger swipe's addon into the target's folder on macOS,
 * and does nothing elsewhere. Unless `required`, a failed compile warns and
 * leaves the app to run without the gesture.
 */
export const buildSwipeAddon = async (
  target: BuildTarget,
  { required }: { required: boolean }
) => {
  if (process.platform !== "darwin") {
    return;
  }

  const output = path.join(outDir(target), SWIPE_ADDON_FILE);
  if ((await modifiedAt(output)) > (await modifiedAt(SWIPE_ADDON_SOURCE))) {
    return;
  }

  const written = `${output}.tmp`;

  try {
    // `--sdk macosx` names Xcode's SDK; without it xcrun may look for a
    // Command Line Tools SDK that is not installed.
    await run("xcrun", [
      "--sdk",
      "macosx",
      "clang++",
      "-bundle",
      "-undefined",
      "dynamic_lookup",
      ...SWIPE_ADDON_ARCHES.flatMap((arch) => ["-arch", arch]),
      "-mmacosx-version-min=13.0",
      "-fobjc-arc",
      "-std=c++20",
      "-O2",
      "-Wall",
      "-Werror",
      "-DNAPI_VERSION=8",
      "-I",
      nodeHeaders(),
      "-framework",
      "AppKit",
      SWIPE_ADDON_SOURCE,
      "-o",
      written,
    ]);
    // A new file rather than one rewritten in place, whose signature macOS
    // may still hold cached from a run that loaded it, and kill the next.
    await rename(written, output);
  } catch (error) {
    await rm(written, { force: true });

    const stderr = (error as { stderr?: string }).stderr ?? String(error);

    if (required) {
      throw new Error(`Couldn't compile the swipe addon:\n${stderr}`, {
        cause: error,
      });
    }

    console.warn(
      `Couldn't compile the swipe addon; running without two-finger swipe.\n${stderr}`
    );
  }
};

/**
 * What is wrong with the addon in each app packed under `folder`: missing
 * from the unpacked files, which a config that drops `asarUnpack` causes, or
 * lacking an architecture, so an installer would ship without the gesture.
 */
export const checkPackedSwipeAddon = async (folder: string) => {
  // electron-builder packs each architecture into a folder of its own,
  // `mac` or `mac-arm64`.
  const names = await readdir(folder);
  const folders = names.filter((name) => name.startsWith("mac"));
  const contents = await Promise.all(
    folders.map((name) => readdir(path.join(folder, name)))
  );
  const apps = folders.flatMap((name, index) =>
    (contents[index] ?? [])
      .filter((entry) => entry.endsWith(".app"))
      .map((entry) => path.join(name, entry))
  );

  if (apps.length === 0) {
    return [`No app packed in ${path.relative(repositoryRoot, folder)}`];
  }

  return Promise.all(
    apps.map(async (app) => {
      const addon = path.join(
        folder,
        app,
        "Contents",
        "Resources",
        "app.asar.unpacked",
        SWIPE_ADDON_FILE
      );
      const shown = path.relative(repositoryRoot, addon);
      let archs: string[];

      try {
        const { stdout } = await run("lipo", ["-archs", addon]);

        archs = stdout.trim().split(/\s+/u);
      } catch {
        return [`${shown} is missing or not a Mach-O file`];
      }

      const missing = SWIPE_ADDON_ARCHES.filter(
        (arch) => !archs.includes(arch)
      );

      if (missing.length > 0) {
        return [`${shown} lacks ${missing.join(" and ")}`];
      }

      console.log(`${shown}: ${archs.join(" ")}`);

      return [];
    })
  ).then((problems) => problems.flat());
};
