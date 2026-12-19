/*
 * Builds the app and packs it for the platform this runs on, unsigned unless
 * --sign asks.
 *
 *   --installers  the installers the release config names, rather than only
 *                 the unpacked app for this machine's architecture
 *   --e2e         the end-to-end suite's variant, into dist/e2e; never with
 *                 --installers, so no installer can carry it
 *   --sign        on macOS, the unpacked development build signed with the
 *                 Developer ID in CSC_LINK, unnotarized; never with --e2e or
 *                 --installers
 */
import { spawnSync } from "node:child_process";
import { rm } from "node:fs/promises";
import path from "node:path";

import { Arch, build, Platform } from "electron-builder";

import { appIdentity } from "#core/app-identity.ts";

import { createConfig, packOutputDir } from "../electron-builder.config.ts";
import manifest from "../package.json" with { type: "json" };
import { repositoryRoot } from "./lib/bundles.ts";
import { parsePackageArgs } from "./lib/package-args.ts";

const request = parsePackageArgs(process.argv.slice(2), {
  platform: process.platform,
  appId: appIdentity({ version: manifest.version, isRelease: true }).appId,
  env: process.env,
});

if ("problem" in request) {
  console.error(request.problem);
  process.exit(1);
}

const { isE2e, isInstallers, isSign } = request;

const built = spawnSync(
  process.execPath,
  [
    path.join(repositoryRoot, "scripts", "build.ts"),
    ...(isE2e ? ["--e2e"] : []),
  ],
  { stdio: "inherit" }
);

if (built.status !== 0) {
  process.exit(built.status ?? 1);
}

const arch = Arch[process.arch as keyof typeof Arch];

if (typeof arch !== "number") {
  console.error(`electron-builder has no architecture named ${process.arch}`);
  process.exit(1);
}

const platform = Platform.current();

// electron-builder signs Windows with any certificate these name, config or
// not, so a build is unsigned whatever the shell exports unless --sign keeps
// the macOS pair.
for (const name of [
  ...(isSign ? [] : ["CSC_LINK", "CSC_KEY_PASSWORD"]),
  "WIN_CSC_LINK",
  "WIN_CSC_KEY_PASSWORD",
]) {
  Reflect.deleteProperty(process.env, name);
}

const variant = isE2e ? "e2e" : "release";

// A stale app from another version could carry another name and id, such as
// the installed Meru's, beside the one packed now.
await rm(packOutputDir(variant), { recursive: true, force: true });

const outputs = await build({
  projectDir: repositoryRoot,
  config: createConfig(variant, { sign: isSign }),
  targets: isInstallers
    ? platform.createTarget()
    : platform.createTarget("dir", arch),
  publish: "never",
});

for (const output of outputs) {
  console.log(path.relative(repositoryRoot, output));
}
