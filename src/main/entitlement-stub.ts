// The entitlement API's stand-in for development and the end-to-end suite,
// imported only under `MERU_BUILD_MODE === "dev"` or `MERU_E2E_BUILD`, so no
// release holds it or trusts its key. Its key pair comes from a seed written
// here in the open: it signs nothing a release would accept, so it is no
// secret, and the build fails if the seed or the public key reaches a
// release.
import { createHash, createPrivateKey, randomBytes, sign } from "node:crypto";

import type { EntitlementFile } from "#core/entitlement-file.ts";
import { DAY, OFFLINE_GRACE } from "#core/entitlement.ts";
import type { Entitlement } from "#core/entitlement.ts";
import { nextLocalDay } from "#core/trial-days.ts";
import type {
  DeactivationAnswer,
  ServerAnswer,
  EntitlementServer,
} from "#platform/entitlement-server.ts";
import type { TextFile } from "#platform/text-file.ts";

const DEV_KEY_SEED = "meru development entitlement key, public by design";

/** The public half of the seed's key pair, raw, base64url. */
export const DEV_PUBLIC_KEY = "ubpt7-KnQIvden48nE3Ku1XnK8_6Xi0CqcSn1yvF-MI";

// An Ed25519 PKCS #8 key is this header and the 32-byte seed.
const PKCS8_ED25519_HEADER = "302e020100300506032b657004220420";

const devPrivateKey = () =>
  createPrivateKey({
    key: Buffer.concat([
      Buffer.from(PKCS8_ED25519_HEADER, "hex"),
      createHash("sha256").update(DEV_KEY_SEED).digest(),
    ]),
    format: "der",
    type: "pkcs8",
  });

/** Signs `payload` as the server would, with the development key. */
export const signDevToken = (payload: Entitlement) => {
  const bytes = Buffer.from(JSON.stringify(payload), "utf-8");

  return `${bytes.toString("base64url")}.${sign(null, bytes, devPrivateKey()).toString("base64url")}`;
};

const TRIAL_LENGTH = 14 * DAY;

/** A name of no meaning, as the server gives a device it activates. */
export const generatedDeviceName = () =>
  `Device ${randomBytes(2).toString("hex").toUpperCase()}`;

/**
 * What the stand-in remembers, as the server would: the trial's start, the
 * keys activated here, and how many times this device was deactivated.
 */
interface StubRecord {
  trialStartedAt?: number;
  deactivations?: number;
  /** Each key's name for this device: the one given at activation, and the person's own. */
  licenses: Record<string, { generated: string; chosen?: string }>;
}

const readRecord = async (file: TextFile): Promise<StubRecord> => {
  try {
    const parsed = JSON.parse(
      (await file.read()) ?? "{}"
    ) as Partial<StubRecord>;

    return {
      ...(typeof parsed.trialStartedAt === "number" && {
        trialStartedAt: parsed.trialStartedAt,
      }),
      ...(typeof parsed.deactivations === "number" && {
        deactivations: parsed.deactivations,
      }),
      licenses: parsed.licenses ?? {},
    };
  } catch {
    return { licenses: {} };
  }
};

/** What `pnpm dev:pro` and `pnpm dev:trial` make every refresh answer. */
export type ForcedTier = "pro" | "trial";

export const FORCED_TIERS: readonly ForcedTier[] = ["pro", "trial"];

const FORCED_TRIAL_DAYS = 7;

const unanswered = () => Promise.resolve({ error: "offline" } as const);

export type EntitlementSave = (file: EntitlementFile) => Promise<void>;

/**
 * The entitlement's save for a run: a forced one keeps it in memory alone,
 * so the profile's next plain run finds `entitlement.json` as it was.
 */
export const forcedRunSave = (
  forced: ForcedTier | undefined,
  save: EntitlementSave
): EntitlementSave => (forced ? () => Promise.resolve() : save);

/**
 * When a trial with `days` left ends: at a midnight rather than `days`
 * times 24 hours on, which would leave one day fewer at midnight or across a
 * clock change.
 */
const trialEndFor = (now: number, days: number) => {
  let instant = now;

  for (let day = 0; day <= days; day += 1) {
    instant = nextLocalDay(instant);
  }

  return instant;
};

/**
 * Answers as the entitlement API would, from a file of its own in the user
 * data folder, so a development profile's trial runs 14 days from its first
 * launch. A key of the right shape activates, except one that starts
 * `MERU-USED-`, which is at its device limit, and one that starts
 * `MERU-0000-`, which no license has. `offline` makes it answer nothing.
 *
 * `forced` answers every refresh with that tier, Pro as a license with no
 * device name or a trial with 7 days left, and every other call as offline,
 * so a forced run neither reads nor writes the file.
 */
export const createStubEntitlementServer = ({
  file,
  now,
  offline,
  forced,
}: {
  file: TextFile;
  now: () => number;
  offline: () => boolean;
  forced?: ForcedTier | undefined;
}): EntitlementServer => {
  const token = (
    deviceId: string,
    fields: Pick<Entitlement, "tier"> &
      Partial<
        Pick<Entitlement, "trialEndsAt" | "licensee" | "deviceLabel" | "reason">
      >
  ): ServerAnswer => {
    const issuedAt = now();

    return {
      token: signDevToken({
        v: 1,
        deviceId,
        issuedAt,
        expiresAt: issuedAt + OFFLINE_GRACE,
        ...fields,
      }),
    };
  };

  const licensed = (deviceId: string, deviceLabel: string) =>
    token(deviceId, { tier: "pro", licensee: "Meru Developer", deviceLabel });

  if (forced) {
    return {
      refresh: ({ deviceId }) => {
        if (offline()) {
          return unanswered();
        }

        return Promise.resolve(
          forced === "pro"
            ? token(deviceId, { tier: "pro", licensee: "Meru Developer" })
            : token(deviceId, {
                tier: "trial",
                trialEndsAt: trialEndFor(now(), FORCED_TRIAL_DAYS),
              })
        );
      },
      activate: unanswered,
      setDeviceLabel: unanswered,
      deactivate: unanswered,
    };
  }

  const answer = async <Answer extends ServerAnswer | DeactivationAnswer>(
    handle: (record: StubRecord) => Answer
  ): Promise<Answer | { error: "offline" }> => {
    if (offline()) {
      return { error: "offline" };
    }

    const record = await readRecord(file);
    const result = handle(record);

    await file.write(`${JSON.stringify(record, undefined, 2)}\n`);

    return result;
  };

  return {
    refresh: ({ deviceId, licenseKey }) =>
      answer((record) => {
        if (licenseKey !== undefined) {
          const license = record.licenses[licenseKey];

          return license
            ? licensed(deviceId, license.chosen ?? license.generated)
            : token(deviceId, { tier: "free", reason: "licenseRefused" });
        }

        record.trialStartedAt ??= now();

        const trialEndsAt = record.trialStartedAt + TRIAL_LENGTH;

        return now() < trialEndsAt
          ? token(deviceId, { tier: "trial", trialEndsAt })
          : token(deviceId, { tier: "free", reason: "trialEnded" });
      }),
    activate: ({ deviceId, licenseKey }) =>
      answer((record) => {
        if (licenseKey.startsWith("MERU-USED-")) {
          return { error: "deviceLimit" };
        }

        if (licenseKey.startsWith("MERU-0000-")) {
          return { error: "invalidKey" };
        }

        const license = record.licenses[licenseKey] ?? {
          generated: generatedDeviceName(),
        };

        record.licenses[licenseKey] = license;

        return licensed(deviceId, license.chosen ?? license.generated);
      }),
    setDeviceLabel: ({ deviceId, licenseKey, deviceLabel }) =>
      answer((record) => {
        const license = record.licenses[licenseKey];

        if (!license) {
          return { error: "refused" };
        }

        // An empty name gives the device back the one it was given.
        record.licenses[licenseKey] = {
          generated: license.generated,
          ...(deviceLabel !== "" && { chosen: deviceLabel }),
        };

        return licensed(deviceId, deviceLabel || license.generated);
      }),
    // The key's place here is freed, so activating it again names the device
    // afresh.
    deactivate: ({ licenseKey }) =>
      answer((record): DeactivationAnswer => {
        record.deactivations = (record.deactivations ?? 0) + 1;

        if (!record.licenses[licenseKey]) {
          return { error: "invalidKey" };
        }

        record.licenses = Object.fromEntries(
          Object.entries(record.licenses).filter(([key]) => key !== licenseKey)
        );

        return { deactivated: true };
      }),
  };
};
