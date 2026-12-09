import path from "node:path";

import type { Log } from "#core/log.ts";
import { NOTIFICATION_SOUNDS, isNotificationSound } from "#core/sounds.ts";
import type { NotificationSound } from "#core/sounds.ts";
import { scaleWav, volumePercent } from "#core/wav-gain.ts";
import type { BinaryFiles } from "#platform/binary-files.ts";
import type { CommandRunner } from "#platform/command-runner.ts";

export interface WantedSound {
  sound: NotificationSound;
  volume: number;
}

/** How the files of one system are named, and which names are Meru's own. */
export interface SoundFileNaming {
  name: (sound: NotificationSound, percent: number, hash: string) => string;
  /** The sound of a name this naming makes, and nothing for any other name. */
  soundOf: (name: string) => NotificationSound | undefined;
}

const WINDOWS_NAME = new RegExp(
  `^(${NOTIFICATION_SOUNDS.join("|")})-(\\d+)-([0-9a-f]{8})\\.wav$`,
  "u"
);

/** `welcome-40-1a2b3c4d.wav`, with no space for a URL to escape. */
export const windowsSoundFileNaming: SoundFileNaming = {
  name: (sound, percent, hash) => `${sound}-${percent}-${hash}.wav`,
  soundOf: (name) => {
    const sound = WINDOWS_NAME.exec(name)?.[1];

    return isNotificationSound(sound) ? sound : undefined;
  },
};

/** The longest `icacls` may take before the file counts as not ready. */
export const GRANT_MS = 10_000;

/** ALL APPLICATION PACKAGES, the account Windows' notification platform reads a toast's sound as. */
const ALL_APPLICATION_PACKAGES = "*S-1-15-2-1";

/**
 * Lets Windows' notification platform read the file, without which a toast
 * plays Windows' default sound in place of it; whether `icacls` exited 0.
 */
export const grantAppPackagesRead =
  (runner: CommandRunner, systemRoot: string) => async (file: string) => {
    try {
      await runner.run(
        path.win32.join(systemRoot, "System32", "icacls.exe"),
        [file, "/grant", `${ALL_APPLICATION_PACKAGES}:(R)`],
        GRANT_MS
      );

      return true;
    } catch {
      return false;
    }
  };

const sha256Hex = async (bytes: Uint8Array<ArrayBuffer>) => {
  const digest = await crypto.subtle.digest("SHA-256", bytes);

  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
};

const keyOf = (sound: NotificationSound, percent: number) =>
  `${sound} ${percent}`;

/** The answer a sound decision asks for, which never waits on a write. */
export interface SoundFiles {
  /** The path of the sound's file at the volume, once written and readable by the system. */
  ready: (sound: NotificationSound, volume: number) => string | undefined;
}

/**
 * Writes Meru's sounds, scaled to a volume, into `folder` for the system to
 * play itself, each task after the one asked before. A name holds the first
 * 8 hex digits of its content's SHA-256, so a name always holds the same
 * content. Only `removeUnused`, run at launch, removes a file, and only one
 * `naming` calls its own that this run has not named.
 */
export const createSoundFiles = ({
  folder,
  files,
  source,
  naming,
  grant,
  log,
}: {
  folder: string;
  files: BinaryFiles;
  /** The sound's bundled WAV. */
  source: (sound: NotificationSound) => Promise<Uint8Array>;
  naming: SoundFileNaming;
  /** Makes the file readable to the system, telling whether it is. */
  grant: (file: string) => Promise<boolean>;
  log: Log;
}) => {
  const ready = new Map<string, string>();
  /** Every name this run made or wanted, which nothing removes. */
  const named = new Set<string>();
  let queue = Promise.resolve();

  const enqueue = (task: () => Promise<void>) => {
    queue = queue.then(task);

    return queue;
  };

  const holds = async (file: string, hash: string) => {
    try {
      const found = await sha256Hex(new Uint8Array(await files.read(file)));

      return found.startsWith(hash);
    } catch {
      return false;
    }
  };

  /** Writes the file unless it is there whole, and answers its path. */
  const write = async (sound: NotificationSound, percent: number) => {
    const bytes = scaleWav(await source(sound), percent / 100);
    const digest = await sha256Hex(bytes);
    const hash = digest.slice(0, 8);
    const name = naming.name(sound, percent, hash);
    const file = path.join(folder, name);

    named.add(name);

    // A run cut short can leave other content under the name.
    if (!(await holds(file, hash))) {
      await files.makeFolder(folder);
      await files.write(file, bytes);
    }

    return file;
  };

  const make = async (sound: NotificationSound, percent: number) => {
    let file: string;

    try {
      file = await write(sound, percent);
    } catch {
      log("sound-file-failed", { sound, reason: "write" });

      return;
    }

    if (await grant(file)) {
      ready.set(keyOf(sound, percent), file);
    } else {
      log("sound-file-failed", { sound, reason: "grant" });
    }
  };

  const remove = async (name: string, sound: NotificationSound) => {
    try {
      await files.remove(path.join(folder, name));
    } catch {
      log("sound-file-failed", { sound, reason: "remove" });
    }
  };

  return {
    ready: (sound: NotificationSound, volume: number) =>
      ready.get(keyOf(sound, volumePercent(volume))),
    /** Writes each wanted file not yet ready, in the background. */
    keep: (wanted: readonly WantedSound[]) =>
      enqueue(async () => {
        const missing = new Map(
          wanted
            .map(({ sound, volume }) => ({
              sound,
              percent: volumePercent(volume),
            }))
            .map((file) => [keyOf(file.sound, file.percent), file] as const)
            .filter(([key]) => !ready.has(key))
        );

        await Promise.all(
          [...missing.values()].map(({ sound, percent }) =>
            make(sound, percent)
          )
        );
      }),
    /** Removes the files of its own this run has not named, after what was asked before. */
    removeUnused: () =>
      enqueue(async () => {
        let names: string[];

        try {
          names = await files.list(folder);
        } catch {
          return;
        }

        await Promise.all(
          names.flatMap((name) => {
            const sound = naming.soundOf(name);

            return sound && !named.has(name) ? [remove(name, sound)] : [];
          })
        );
      }),
  };
};
