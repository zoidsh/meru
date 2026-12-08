import type { KeyObject } from "node:crypto";
import path from "node:path";

import type { EntitlementFile } from "#core/entitlement-file.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import type { createAppLifecycle } from "#platform/app.ts";
import type { Clipboard } from "#platform/clipboard.ts";
import { readDeviceId } from "#platform/device-id.ts";
import { createUnreachableEntitlementServer } from "#platform/entitlement-server.ts";
import type { EntitlementServer } from "#platform/entitlement-server.ts";
import { createPower } from "#platform/power.ts";
import { createTextFile } from "#platform/text-file.ts";
import type { TextFile } from "#platform/text-file.ts";

import {
  DEV_PUBLIC_KEY,
  FORCED_TIERS,
  createStubEntitlementServer,
  forcedRunSave,
} from "../entitlement-stub.ts";
import type { EntitlementSave } from "../entitlement-stub.ts";
import { publicKeyFromRaw } from "../entitlement-token.ts";
import { createEntitlement, saveEntitlementFile } from "../entitlement.ts";
import { createLicenseRequests } from "../license-requests.ts";
import {
  exposeEntitlementToSuite,
  suiteEntitlementFile,
  suiteEntitlementServer,
} from "./test-build.ts";

/**
 * The server and the key its tokens verify with. Development and the suite
 * get the stand-in; a release, until the entitlement API exists, a server
 * that never answers and no key, so it holds no token and gates nothing.
 * `pnpm dev:pro` and `pnpm dev:trial` force the stand-in's answer and keep
 * the entitlement in memory alone, so the profile's next plain run finds
 * both files as they were.
 */
const entitlementSource = (
  userDataPath: string,
  save: EntitlementSave
): {
  server: EntitlementServer;
  publicKey: KeyObject | undefined;
  save: EntitlementSave;
} => {
  if (MERU_BUILD_MODE === "dev" || MERU_E2E_BUILD) {
    const forced =
      MERU_BUILD_MODE === "dev"
        ? FORCED_TIERS.find((tier) => tier === process.env.MERU_DEV_ENTITLEMENT)
        : undefined;

    return {
      server: suiteEntitlementServer(
        createStubEntitlementServer({
          file: createTextFile(
            path.join(userDataPath, "entitlement-stub.json")
          ),
          now: Date.now,
          offline: () => process.env.MERU_STUB_OFFLINE === "1",
          forced,
        })
      ),
      publicKey: publicKeyFromRaw(DEV_PUBLIC_KEY),
      save: forcedRunSave(forced, save),
    };
  }

  return {
    server: createUnreachableEntitlementServer(),
    publicKey: undefined,
    save,
  };
};

/**
 * The entitlement, read from its store with no network and refreshed in the
 * background from here on.
 */
export const wireEntitlement = async ({
  lifecycle,
  file,
  initial,
  clipboard,
  log,
}: {
  lifecycle: ReturnType<typeof createAppLifecycle>;
  file: TextFile;
  initial: EntitlementFile;
  clipboard: Clipboard;
  log: Log;
}) => {
  // A device whose id cannot be read verifies no token and asks nothing.
  const deviceId = await readDeviceId().catch((error: unknown) => {
    log("device-id-read-failed", { error: scrub.error(error) });

    return "";
  });
  const entitlement = createEntitlement({
    initial: suiteEntitlementFile(initial, deviceId),
    ...entitlementSource(lifecycle.userDataPath, (next) =>
      saveEntitlementFile(file, next)
    ),
    deviceId,
    clipboard,
    now: Date.now,
    log,
  });

  const firstRefresh = entitlement.start();

  createPower().onResume(() => {
    void entitlement.resume();
  });

  lifecycle.onBeforeQuit(entitlement.dispose);

  exposeEntitlementToSuite(entitlement);

  // One for every surface that sends a license request.
  return {
    entitlement,
    licenseRequests: createLicenseRequests(),
    /** Settles once the launch's refresh has answered or failed. */
    firstRefresh,
  };
};
