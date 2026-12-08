import { createHash, createPrivateKey, createPublicKey } from "node:crypto";

import { describe, expect, it } from "vitest";

import type { EntitlementFile } from "#core/entitlement-file.ts";
import { DAY } from "#core/entitlement.ts";
import { silentLog } from "#core/log.fake.ts";
import { fakeTextFile } from "#platform/text-file.fake.ts";

import {
  DEV_PUBLIC_KEY,
  FORCED_TIERS,
  createStubEntitlementServer,
  signDevToken,
} from "./entitlement-stub.ts";
import type { ForcedTier } from "./entitlement-stub.ts";
import { publicKeyFromRaw, verifyToken } from "./entitlement-token.ts";
import { createEntitlement, saveEntitlementFile } from "./entitlement.ts";

const START = Date.UTC(2026, 10, 1);
const publicKey = publicKeyFromRaw(DEV_PUBLIC_KEY);

const setup = () => {
  const files = new Map<string, string>();
  let now = START;
  let offline = false;
  const server = createStubEntitlementServer({
    file: fakeTextFile("/data/entitlement-stub.json", files),
    now: () => now,
    offline: () => offline,
  });

  const read = (answer: Awaited<ReturnType<typeof server.refresh>>) =>
    "token" in answer
      ? verifyToken(answer.token, publicKey, "device")
      : answer.error;

  return {
    server,
    read,
    files,
    later: (ms: number) => {
      now += ms;
    },
    goOffline: () => {
      offline = true;
    },
  };
};

describe(createStubEntitlementServer, () => {
  it("signs with the public key it names", () => {
    const token = signDevToken({
      v: 1,
      tier: "pro",
      deviceId: "device",
      issuedAt: 1,
      expiresAt: 2,
    });

    expect(verifyToken(token, publicKey, "device")).toMatchObject({
      tier: "pro",
    });
  });

  it("names the public key the seed's pair holds", () => {
    const seed = createHash("sha256")
      .update("meru development entitlement key, public by design")
      .digest();
    const privateKey = createPrivateKey({
      key: Buffer.concat([
        Buffer.from("302e020100300506032b657004220420", "hex"),
        seed,
      ]),
      format: "der",
      type: "pkcs8",
    });

    expect(createPublicKey(privateKey).export({ format: "jwk" }).x).toBe(
      DEV_PUBLIC_KEY
    );
  });

  it("runs a trial 14 days from the device's first refresh, then ends it", async () => {
    const { server, read, later } = setup();

    expect(read(await server.refresh({ deviceId: "device" }))).toMatchObject({
      tier: "trial",
      trialEndsAt: START + 14 * DAY,
      expiresAt: START + 14 * DAY,
    });

    later(14 * DAY);

    expect(read(await server.refresh({ deviceId: "device" }))).toMatchObject({
      tier: "free",
      reason: "trialEnded",
    });
  });

  it("activates a key, answers for it after, and refuses one it never saw", async () => {
    const { server, read } = setup();

    expect(
      read(
        await server.activate({
          deviceId: "device",
          licenseKey: "MERU-ABCD-0001",
        })
      )
    ).toMatchObject({
      tier: "pro",
      deviceLabel: expect.stringMatching(/^Device [0-9A-F]{4}$/u),
    });
    expect(
      read(
        await server.refresh({
          deviceId: "device",
          licenseKey: "MERU-ABCD-0001",
        })
      )
    ).toMatchObject({ tier: "pro" });
    expect(
      read(
        await server.refresh({
          deviceId: "device",
          licenseKey: "MERU-ZZZZ-0001",
        })
      )
    ).toMatchObject({ tier: "free", reason: "licenseRefused" });
  });

  it("answers a used key with the device limit, a key of no license as invalid, and nothing offline", async () => {
    const { server, goOffline } = setup();
    const activate = (licenseKey: string) =>
      server.activate({ deviceId: "device", licenseKey });

    await expect(activate("MERU-USED-0001")).resolves.toStrictEqual({
      error: "deviceLimit",
    });
    await expect(activate("MERU-0000-0001")).resolves.toStrictEqual({
      error: "invalidKey",
    });

    goOffline();

    await expect(server.refresh({ deviceId: "device" })).resolves.toStrictEqual(
      {
        error: "offline",
      }
    );
  });

  it("deactivates a key, counting each call, then refuses it as any key it never saw; the trial's start stays", async () => {
    const { server, read, files } = setup();
    const licenseKey = "MERU-GOOD-0001";

    await server.refresh({ deviceId: "device" });
    await server.activate({ deviceId: "device", licenseKey });

    await expect(
      server.deactivate({ deviceId: "device", licenseKey })
    ).resolves.toStrictEqual({ deactivated: true });
    await expect(
      server.deactivate({ deviceId: "device", licenseKey })
    ).resolves.toStrictEqual({ error: "invalidKey" });
    expect(
      read(await server.refresh({ deviceId: "device", licenseKey }))
    ).toMatchObject({ tier: "free", reason: "licenseRefused" });
    expect(
      JSON.parse(files.get("/data/entitlement-stub.json") ?? "")
    ).toStrictEqual({ trialStartedAt: START, deactivations: 2, licenses: {} });
  });
});

const STUB_PATH = "/data/entitlement-stub.json";
const STORE_PATH = "/data/entitlement.json";
// Midday, so a trial begun now has its full count of calendar days.
const MIDDAY = Date.UTC(2026, 10, 1, 12);
const OFFLINE = { error: "offline" };

/**
 * A development profile's two files, and its launches composed as
 * `wireEntitlement` composes them: a forced one keeps the entitlement in
 * memory alone.
 */
const createProfile = (files = new Map<string, string>(), at = MIDDAY) => {
  let now = at;

  const launch = async (forced?: ForcedTier) => {
    const store = fakeTextFile(STORE_PATH, files);
    const stored = files.get(STORE_PATH);
    const entitlement = createEntitlement({
      initial:
        stored === undefined
          ? { version: 1 }
          : (JSON.parse(stored) as EntitlementFile),
      save: forced
        ? () => Promise.resolve()
        : (next) => saveEntitlementFile(store, next),
      server: createStubEntitlementServer({
        file: fakeTextFile(STUB_PATH, files),
        now: () => now,
        offline: () => false,
        forced,
      }),
      publicKey,
      deviceId: "device",
      clipboard: { writeText: () => Promise.resolve() },
      now: () => now,
      log: silentLog,
    });

    await entitlement.start();

    return entitlement;
  };

  return {
    files,
    now: () => now,
    launch,
    later: (ms: number) => {
      now += ms;
    },
  };
};

type Profile = ReturnType<typeof createProfile>;

const launchAndQuit = async (profile: Profile) => {
  const entitlement = await profile.launch();

  entitlement.dispose();
};

const RECORDS: [string, (profile: Profile) => Promise<void>][] = [
  [
    "no record",
    async () => {
      // A profile never launched.
    },
  ],
  [
    "a running trial",
    async (profile) => {
      await launchAndQuit(profile);
      profile.later(3 * DAY);
    },
  ],
  [
    "an ended trial, the free version chosen",
    async (profile) => {
      await launchAndQuit(profile);
      profile.later(20 * DAY);

      const entitlement = await profile.launch();

      await entitlement.continueFree();
      entitlement.dispose();
    },
  ],
  [
    "an activated key",
    async (profile) => {
      const entitlement = await profile.launch();

      await entitlement.activate("MERU-GOOD-0001");
      await entitlement.setDeviceName("Studio");
      entitlement.dispose();
    },
  ],
];

const CASES = RECORDS.flatMap(([name, makeRecord]) =>
  FORCED_TIERS.map((forced) => ({ forced, name, makeRecord }))
);

const FORCED_STATE = {
  pro: {
    status: "licensed",
    tier: "pro",
    licensee: "Meru Developer",
    deviceName: null,
    trialDaysLeft: null,
  },
  trial: { status: "trial", tier: "trial", trialDaysLeft: 7 },
} as const;

/** A profile holding `makeRecord`'s record, and a copy of its files as they were. */
const profileWith = async (makeRecord: (profile: Profile) => Promise<void>) => {
  const profile = createProfile();

  await makeRecord(profile);

  return { profile, before: new Map(profile.files) };
};

describe("a forced development run", () => {
  it.each(CASES)(
    "runs as $forced over $name, writing nothing whatever is done in it",
    async ({ forced, makeRecord }) => {
      const { profile, before } = await profileWith(makeRecord);
      const entitlement = await profile.launch(forced);

      expect(entitlement.snapshot()).toMatchObject(FORCED_STATE[forced]);
      expect(entitlement.can("profiles")).toBeTruthy();
      await expect(
        entitlement.activate("MERU-GOOD-0002")
      ).resolves.toMatchObject({ ok: false, error: "offline" });

      await entitlement.setDeviceName("Laptop");
      await entitlement.removeLicense();
      entitlement.dispose();

      expect(profile.files).toStrictEqual(before);
    }
  );

  it.each(CASES)(
    "leaves the next plain run over $name as it was, after running as $forced",
    async ({ forced, makeRecord }) => {
      const { profile, before } = await profileWith(makeRecord);
      // What the next plain run would show had the forced one never been.
      const untouched = createProfile(new Map(before), profile.now());
      const expected = await untouched.launch();

      expected.dispose();

      const entitlement = await profile.launch(forced);

      await entitlement.removeLicense();
      entitlement.dispose();

      const plain = await profile.launch();

      plain.dispose();

      expect(plain.snapshot()).toStrictEqual(expected.snapshot());
      expect(profile.files).toStrictEqual(untouched.files);
    }
  );

  it.each(FORCED_TIERS)(
    "answers every call but a refresh as offline when forced to %s",
    async (forced) => {
      const server = createStubEntitlementServer({
        file: fakeTextFile(STUB_PATH, new Map()),
        now: () => MIDDAY,
        offline: () => false,
        forced,
      });
      const request = { deviceId: "device", licenseKey: "MERU-GOOD-0001" };

      await expect(
        Promise.all([
          server.activate(request),
          server.setDeviceLabel({ ...request, deviceLabel: "" }),
          server.deactivate(request),
        ])
      ).resolves.toStrictEqual(Array.from({ length: 3 }, () => OFFLINE));
    }
  );

  it.each([...FORCED_TIERS, undefined])(
    "answers nothing offline, forced to %s",
    async (forced) => {
      const server = createStubEntitlementServer({
        file: fakeTextFile(STUB_PATH, new Map()),
        now: () => MIDDAY,
        offline: () => true,
        forced,
      });

      await expect(
        server.refresh({ deviceId: "device" })
      ).resolves.toStrictEqual(OFFLINE);
    }
  );

  it.each([0, 12, 23])(
    "leaves the trial 7 days from a launch at %i o'clock",
    async (hour) => {
      const profile = createProfile(
        new Map(),
        new Date(2026, 2, 26, hour).getTime()
      );
      const entitlement = await profile.launch("trial");

      entitlement.dispose();

      expect(entitlement.snapshot().trialDaysLeft).toBe(7);
    }
  );
});
