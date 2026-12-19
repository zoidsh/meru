import { describe, expect, it } from "vitest";

import { DEV_IDENTITY } from "#core/app-identity.ts";

import { createConfig } from "../../electron-builder.config.ts";
import { parsePackageArgs } from "./package-args.ts";

const signingEnv = {
  CSC_LINK: "certificate",
  CSC_KEY_PASSWORD: "password",
  APPLE_TEAM_ID: "TEAM",
};

const onMac = {
  platform: "darwin" as const,
  appId: DEV_IDENTITY.appId,
  env: signingEnv,
};

describe(parsePackageArgs, () => {
  it("packs unsigned without --sign, whatever the environment holds", () => {
    expect(parsePackageArgs([], onMac)).toStrictEqual({
      isE2e: false,
      isInstallers: false,
      isSign: false,
    });
    expect(
      parsePackageArgs(["--installers"], { ...onMac, appId: "sh.zoid.meru" })
    ).toStrictEqual({ isE2e: false, isInstallers: true, isSign: false });
  });

  it("signs a development build on macOS when the certificate is given", () => {
    expect(parsePackageArgs(["--sign"], onMac)).toStrictEqual({
      isE2e: false,
      isInstallers: false,
      isSign: true,
    });
  });

  it("refuses --sign with the end-to-end variant or installers", () => {
    expect(parsePackageArgs(["--sign", "--e2e"], onMac)).toHaveProperty(
      "problem"
    );
    expect(parsePackageArgs(["--sign", "--installers"], onMac)).toHaveProperty(
      "problem"
    );
  });

  it("refuses --sign on any other platform", () => {
    for (const platform of ["win32", "linux"] as const) {
      expect(
        parsePackageArgs(["--sign"], { ...onMac, platform })
      ).toHaveProperty("problem");
    }
  });

  it("refuses to sign a build that is the installed Meru", () => {
    expect(
      parsePackageArgs(["--sign"], { ...onMac, appId: "sh.zoid.meru" })
    ).toStrictEqual({
      problem:
        "--sign signs only a development build, never one that is sh.zoid.meru.",
    });
  });

  it("names each signing variable that is missing or empty", () => {
    expect(
      parsePackageArgs(["--sign"], {
        ...onMac,
        env: { CSC_LINK: "certificate", CSC_KEY_PASSWORD: "" },
      })
    ).toStrictEqual({
      problem:
        "--sign needs CSC_KEY_PASSWORD, APPLE_TEAM_ID: run it under op run --env-file .env.signing.op.",
    });
  });

  it("keeps refusing unknown arguments and installers of the end-to-end variant", () => {
    expect(parsePackageArgs(["--sgn"], onMac)).toStrictEqual({
      problem: "Unknown arguments: --sgn",
    });
    expect(parsePackageArgs(["--e2e", "--installers"], onMac)).toHaveProperty(
      "problem"
    );
  });
});

describe(createConfig, () => {
  it("leaves a build unsigned unless asked", () => {
    const config = createConfig("release");

    expect(config.mac?.identity).toBeNull();
    expect(config.forceCodeSigning).toBeUndefined();
  });

  it("signs the development build with the hardened runtime and entitlements, unnotarized", () => {
    const config = createConfig("release", { sign: true });

    expect(config.appId).toBe(DEV_IDENTITY.appId);
    expect(config.forceCodeSigning).toBeTruthy();
    expect(config.mac).not.toHaveProperty("identity");
    expect(config.mac).toMatchObject({
      hardenedRuntime: true,
      entitlements: expect.stringMatching(/build\/entitlements\.mac\.plist$/u),
      entitlementsInherit: expect.stringMatching(
        /build\/entitlements\.mac\.plist$/u
      ),
      notarize: false,
      timestamp: "none",
    });
    expect(config.mac).not.toHaveProperty("provisioningProfile");
  });
});
