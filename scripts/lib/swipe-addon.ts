import { execFile } from "node:child_process";
import { mkdtemp, rename, rm } from "node:fs/promises";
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
  // Linked under its own name, which the linker's ad hoc signature takes as
  // its identifier, then moved into place: a file rewritten in place may be
  // killed at its next load for the signature macOS cached from the last.
  const folder = await mkdtemp(path.join(outDir(target), ".swipe-addon-"));
  const written = path.join(folder, SWIPE_ADDON_FILE);

  try {
    // `--sdk macosx` names Xcode's SDK; without it xcrun may look for a
    // Command Line Tools SDK that is not installed.
    const { stderr } = await run("xcrun", [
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
      "-Wextra",
      "-DNAPI_VERSION=8",
      "-I",
      nodeHeaders(),
      "-framework",
      "AppKit",
      "-framework",
      "QuartzCore",
      SWIPE_ADDON_SOURCE,
      "-o",
      written,
    ]);

    if (stderr.trim() !== "") {
      console.warn(stderr.trimEnd());
    }

    await rename(written, output);
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr ?? String(error);

    if (required) {
      throw new Error(`Couldn't compile the swipe addon:\n${stderr}`, {
        cause: error,
      });
    }

    console.warn(
      `Couldn't compile the swipe addon; running without two-finger swipe.\n${stderr}`
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
};

/**
 * What is wrong with the addon in a packed macOS app, if anything: missing
 * from the unpacked files, which a config that drops `asarUnpack` causes, or
 * lacking an architecture, so an installer would ship without the gesture.
 */
export const packedSwipeAddonProblem = async (appBundle: string) => {
  const addon = path.join(
    appBundle,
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
    return `${shown} is missing or not a Mach-O file`;
  }

  const missing = SWIPE_ADDON_ARCHES.filter((arch) => !archs.includes(arch));

  if (missing.length > 0) {
    return `${shown} lacks ${missing.join(" and ")}`;
  }

  console.log(`${shown}: ${archs.join(" ")}`);
};
