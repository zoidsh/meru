import { copyFile, readdir, rm, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { BuildOptions } from "rolldown";

import { appIdentity, WINDOW_ICON } from "#core/app-identity.ts";
import type { Platform } from "#core/platform.ts";
import { trayImageNames } from "#core/tray.ts";

import manifest from "../../package.json" with { type: "json" };
import { linguiForRolldown } from "./lingui.ts";

/**
 * What a build is for. `e2e` is a production build that also carries what only
 * the end-to-end suite may switch on; a release is only ever built as `prod`.
 */
export type BuildTarget = "dev" | "prod" | "e2e";

export const repositoryRoot = path.resolve(import.meta.dirname, "..", "..");

/** Each target builds into a folder of its own, which is a complete app. */
export const outDir = (target: BuildTarget) =>
  path.join(repositoryRoot, "out", target);

/** Vite's config for every renderer; its root is the shell's folder. */
export const rendererViteConfig = path.join(repositoryRoot, "vite.config.ts");

/**
 * Each renderer, built from its folder under `src` into the folder of the
 * same name in the output, which the app's scheme serves as a host of its own.
 */
export const RENDERERS = ["shell", "settings"] as const;

export const rendererRoot = (renderer: (typeof RENDERERS)[number]) =>
  path.join(repositoryRoot, "src", renderer);

/** Only `prod` builds a release; `pnpm start` runs the same build. */
export const identityFor = (target: BuildTarget) =>
  appIdentity({ version: manifest.version, isRelease: target === "prod" });

export const cleanOutDir = async (target: BuildTarget) => {
  await rm(outDir(target), { recursive: true, force: true });
  await mkdir(outDir(target), { recursive: true });
};

/** The `package.json` Electron reads the app's name, version and entry from. */
export const writeAppManifest = async (target: BuildTarget) => {
  await writeFile(
    path.join(outDir(target), "package.json"),
    `${JSON.stringify(
      {
        name: manifest.name,
        productName: identityFor(target).productName,
        version: manifest.version,
        private: true,
        main: "main.mjs",
      },
      undefined,
      2
    )}\n`
  );
};

/**
 * The tray's images for the platform this builds on, which is the one it
 * packs for, into `tray` beside main's bundle.
 */
export const copyTrayImages = async (target: BuildTarget) => {
  const directory = path.join(outDir(target), "tray");

  await mkdir(directory, { recursive: true });
  await Promise.all(
    trayImageNames(process.platform as Platform).map((name) =>
      copyFile(
        path.join(repositoryRoot, "resources", "tray", name),
        path.join(directory, name)
      )
    )
  );
};

/**
 * Linux's window icon beside main's bundle, which `openingOptions` names;
 * macOS and Windows take theirs from the bundle and the executable.
 */
export const copyWindowIcon = async (target: BuildTarget) => {
  if (process.platform !== "linux") {
    return;
  }

  await copyFile(
    path.join(repositoryRoot, "build", "icons", "512x512.png"),
    path.join(outDir(target), WINDOW_ICON)
  );
};

/** Where the shell's page finds Meru's sounds, by their own names. */
const SOUNDS_FOLDER = path.join("shell", "sounds");

/**
 * Meru's sounds, one copy under their own names in the shell's output, which
 * the shell plays from beside its page and main reads to write the files a
 * system plays itself. After the shell's build, which empties its folder.
 */
export const copySounds = async (target: BuildTarget) => {
  const from = path.join(repositoryRoot, "src", SOUNDS_FOLDER);
  const directory = path.join(outDir(target), SOUNDS_FOLDER);

  const names = await readdir(from);

  await mkdir(directory, { recursive: true });
  await Promise.all(
    names
      .filter((name) => name.endsWith(".wav"))
      .map((name) =>
        copyFile(path.join(from, name), path.join(directory, name))
      )
  );
};

/** Gmail's preload, which loads with every document in Gmail's view. */
export const GMAIL_PRELOAD = "preload-gmail.cjs";

/**
 * What a production build of Gmail's preload should stay under, minified,
 * which the build warns about when passed: a library pulled in by accident
 * shows as a jump.
 */
export const GMAIL_PRELOAD_BUDGET = 16 * 1024;

/** The preload of every Google app that may show notifications. */
export const GOOGLE_APP_PRELOAD = "preload-google-app.cjs";

/**
 * What a production build of the Google apps' preload should stay under,
 * minified, which the build warns about when passed: a little above the
 * takeover of two functions, which it is and should stay.
 */
export const GOOGLE_APP_PRELOAD_BUDGET = 1280;

/** The preload of the editors on `docs.google.com`, which paste from their Edit menu. */
export const DOCS_PRELOAD = "preload-docs.cjs";

/**
 * What a production build of the editors' preload should stay under,
 * minified, which the build warns about when passed: a little above the two
 * globals it sets, which it is and should stay.
 */
export const DOCS_PRELOAD_BUDGET = 256;

/**
 * The page's half of the two-finger swipe on macOS, which the main frame of
 * every page in a profile's session runs before its view's own preload.
 */
export const SCROLL_EDGE_PRELOAD = "preload-scroll-edge.cjs";

/**
 * What a production build of the scroll-edge preload should stay under,
 * minified, which the build warns about when passed: it runs in every page,
 * beside the page's own preload. Room for its walk of the page and
 * es-toolkit's throttle, which brings the debounce it builds on, and little
 * more.
 */
export const SCROLL_EDGE_PRELOAD_BUDGET = 3072;

/**
 * What's new's Markdown renderer belongs to the Settings window alone. Its
 * bundle is told by the name of one of its options, which survives
 * minification; a build missing it there fails too, so a renamed option
 * cannot quietly void the check.
 */
export const SETTINGS_ONLY = {
  library: "markdown-to-jsx",
  marker: "optimizeForStreaming",
  folder: "settings",
} as const;

export const appBundles = (target: BuildTarget): BuildOptions[] => {
  const mode = target === "dev" ? "dev" : "prod";
  const minify = mode === "prod" ? { mangle: { keepNames: true } } : false;

  return [
    {
      input: path.join(repositoryRoot, "src", "main", "index.ts"),
      platform: "node",
      external: ["electron"],
      plugins: linguiForRolldown(mode === "prod"),
      transform: {
        define: {
          MERU_BUILD_MODE: JSON.stringify(mode),
          MERU_E2E_BUILD: JSON.stringify(target === "e2e"),
          MERU_APP_ID: JSON.stringify(identityFor(target).appId),
          // Libraries drop their development-only code on it, such as
          // Lingui's message compiler, which a catalog compiled at build time
          // makes dead weight.
          "process.env.NODE_ENV": JSON.stringify(
            mode === "prod" ? "production" : "development"
          ),
        },
      },
      output: {
        file: path.join(outDir(target), "main.mjs"),
        format: "esm",
        // One file still: a dynamic import's module is inlined, evaluated
        // only once the import runs.
        codeSplitting: false,
        minify,
        sourcemap: mode === "dev",
      },
    },
    {
      input: path.join(repositoryRoot, "src", "preload", "shell", "index.ts"),
      // A sandboxed preload cannot load modules, so it is one CommonJS file.
      platform: "browser",
      external: ["electron"],
      output: {
        file: path.join(outDir(target), "preload-shell.cjs"),
        format: "cjs",
        minify,
        sourcemap: mode === "dev",
      },
    },
    {
      input: path.join(
        repositoryRoot,
        "src",
        "preload",
        "settings",
        "index.ts"
      ),
      platform: "browser",
      external: ["electron"],
      output: {
        file: path.join(outDir(target), "preload-settings.cjs"),
        format: "cjs",
        minify,
        sourcemap: mode === "dev",
      },
    },
    {
      input: path.join(repositoryRoot, "src", "preload", "gmail", "index.ts"),
      platform: "browser",
      external: ["electron"],
      transform: {
        define: { MERU_E2E_BUILD: JSON.stringify(target === "e2e") },
      },
      output: {
        file: path.join(outDir(target), GMAIL_PRELOAD),
        format: "cjs",
        // Its names would count against the budget, and it logs no stack.
        minify: mode === "prod",
        sourcemap: mode === "dev",
      },
    },
    {
      input: path.join(
        repositoryRoot,
        "src",
        "preload",
        "google-app",
        "index.ts"
      ),
      platform: "browser",
      external: ["electron"],
      output: {
        file: path.join(outDir(target), GOOGLE_APP_PRELOAD),
        format: "cjs",
        // Never with kept names, whose helper the function it hands the page
        // as source would call, and the page has none.
        minify: mode === "prod",
        sourcemap: mode === "dev",
      },
    },
    {
      input: path.join(repositoryRoot, "src", "preload", "docs", "index.ts"),
      platform: "browser",
      external: ["electron"],
      output: {
        file: path.join(outDir(target), DOCS_PRELOAD),
        format: "cjs",
        // As the Google apps' preload: it hands the page a function as source.
        minify: mode === "prod",
        sourcemap: mode === "dev",
      },
    },
    {
      input: path.join(
        repositoryRoot,
        "src",
        "preload",
        "scroll-edge",
        "index.ts"
      ),
      platform: "browser",
      external: ["electron"],
      output: {
        file: path.join(outDir(target), SCROLL_EDGE_PRELOAD),
        format: "cjs",
        // Its names would count against the budget, and it logs no stack.
        minify: mode === "prod",
        sourcemap: mode === "dev",
      },
    },
  ];
};
