import { isReleaseAppId } from "#core/app-identity.ts";

export interface PackageRequest {
  isE2e: boolean;
  isInstallers: boolean;
  isSign: boolean;
}

/** What `--sign` reads electron-builder's Developer ID signature from. */
export const SIGNING_ENV = ["CSC_LINK", "CSC_KEY_PASSWORD", "APPLE_TEAM_ID"];

/**
 * What `pnpm package` was asked for, or why it must not run. `appId` is the
 * identity a release-variant build of this version would carry.
 */
export const parsePackageArgs = (
  argv: readonly string[],
  {
    platform,
    appId,
    env,
  }: {
    platform: NodeJS.Platform;
    appId: string;
    env: Readonly<Record<string, string | undefined>>;
  }
): PackageRequest | { problem: string } => {
  const args = new Set(argv);
  const isE2e = args.delete("--e2e");
  const isInstallers = args.delete("--installers");
  const isSign = args.delete("--sign");

  if (args.size > 0) {
    return { problem: `Unknown arguments: ${[...args].join(" ")}` };
  }

  if (isE2e && isInstallers) {
    return {
      problem: "The end-to-end variant is never packed into installers.",
    };
  }

  if (!isSign) {
    return { isE2e, isInstallers, isSign };
  }

  if (isE2e || isInstallers) {
    return {
      problem:
        "--sign packs only the unpacked app, never the end-to-end variant or installers.",
    };
  }

  if (platform !== "darwin") {
    return { problem: "--sign signs for macOS and runs only on macOS." };
  }

  // A launch from Finder or the Dock carries no --user-data-dir, so a signed
  // build named Meru would open the installed Meru's profiles.
  if (isReleaseAppId(appId)) {
    return {
      problem: `--sign signs only a development build, never one that is ${appId}.`,
    };
  }

  const missing = SIGNING_ENV.filter((name) => !env[name]);

  if (missing.length > 0) {
    return {
      problem: `--sign needs ${missing.join(", ")}: run it under op run --env-file .env.signing.op.`,
    };
  }

  return { isE2e, isInstallers, isSign };
};
