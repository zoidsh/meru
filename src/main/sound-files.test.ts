import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { recordInto } from "#core/log.fake.ts";
import type { NotificationSound } from "#core/sounds.ts";
import { scaleWav } from "#core/wav-gain.ts";
import { nodeBinaryFiles } from "#platform/binary-files.ts";
import type { BinaryFiles } from "#platform/binary-files.ts";
import type { CommandRunner } from "#platform/command-runner.ts";

import {
  GRANT_MS,
  createSoundFiles,
  grantAppPackagesRead,
  windowsSoundFileNaming,
} from "./sound-files.ts";

const SOUNDS = path.join(import.meta.dirname, "..", "shell", "sounds");

const bundled = (sound: NotificationSound) =>
  readFile(path.join(SOUNDS, `${sound}.wav`));

const hashOf = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 8);

const folders: string[] = [];

/** An `icacls` that exits 0, or as `exit` says, recording each run. */
const fakeRunner = (exit = 0) => {
  const runs: { file: string; args: readonly string[]; timeout: number }[] = [];
  const runner: CommandRunner = {
    run: (file, args, timeout) => {
      runs.push({ file, args, timeout });

      return exit === 0
        ? Promise.resolve("processed file")
        : Promise.reject(
            Object.assign(new Error("Command failed"), { code: exit })
          );
    },
  };

  return { runner, runs };
};

const setup = async ({
  exit = 0,
  files = nodeBinaryFiles,
}: { exit?: number; files?: BinaryFiles } = {}) => {
  const root = await mkdtemp(path.join(tmpdir(), "meru-sound-files-"));
  const folder = path.join(root, "notification-sounds");
  const logs: string[] = [];
  const { runner, runs } = fakeRunner(exit);

  folders.push(root);

  const keeper = createSoundFiles({
    folder,
    files,
    source: bundled,
    naming: windowsSoundFileNaming,
    grant: grantAppPackagesRead(runner, "C:\\Windows"),
    log: recordInto(logs),
  });

  return {
    root,
    folder,
    keeper,
    runs,
    logs,
    names: async () => {
      const names = await readdir(folder);

      return names.toSorted();
    },
    /** Each file's name less its hash. */
    unhashed: async () => {
      const names = await readdir(folder);

      return names
        .map((name) => name.slice(0, -"-1a2b3c4d.wav".length))
        .toSorted();
    },
  };
};

describe(createSoundFiles, () => {
  afterEach(async () => {
    await Promise.all(
      folders
        .splice(0)
        .map((folder) => rm(folder, { recursive: true, force: true }))
    );
  });

  it("writes the sound scaled to the volume under its sound, volume and hash, and answers its path", async () => {
    const { keeper, folder } = await setup();

    await keeper.keep([{ sound: "welcome", volume: 0.4 }]);

    const expected = scaleWav(await bundled("welcome"), 0.4);
    const file = path.join(folder, `welcome-40-${hashOf(expected)}.wav`);

    const written = await readFile(file);

    expect(keeper.ready("welcome", 0.4)).toBe(file);
    expect(new Uint8Array(written)).toStrictEqual(expected);
  });

  it("answers the same file for a volume that rounds to the same 5 %", async () => {
    const { keeper } = await setup();

    await keeper.keep([{ sound: "nod", volume: 0.42 }]);

    expect(keeper.ready("nod", 0.4)).toMatch(/nod-40-[0-9a-f]{8}\.wav$/u);
    expect(keeper.ready("nod", 0.43)).toBeUndefined();
  });

  it("writes one file for each sound and volume the settings name, once", async () => {
    const { keeper, unhashed } = await setup();

    await keeper.keep([
      { sound: "welcome", volume: 1 },
      { sound: "sunrise", volume: 1 },
      { sound: "nod", volume: 1 },
      { sound: "welcome", volume: 1 },
    ]);

    await expect(unhashed()).resolves.toStrictEqual([
      "nod-100",
      "sunrise-100",
      "welcome-100",
    ]);
  });

  it("is not ready while the file is being written", async () => {
    const { keeper } = await setup();

    const writing = keeper.keep([{ sound: "welcome", volume: 1 }]);

    expect(keeper.ready("welcome", 1)).toBeUndefined();

    await writing;

    expect(keeper.ready("welcome", 1)).toBeDefined();
  });

  it("grants read to ALL APPLICATION PACKAGES by icacls in System32, under a time limit", async () => {
    const { keeper, runs } = await setup();

    await keeper.keep([{ sound: "welcome", volume: 1 }]);

    expect(runs).toStrictEqual([
      {
        file: "C:\\Windows\\System32\\icacls.exe",
        args: [keeper.ready("welcome", 1), "/grant", "*S-1-15-2-1:(R)"],
        timeout: GRANT_MS,
      },
    ]);
  });

  it("is not ready when icacls fails, says so with the sound alone, and tries again at the next change", async () => {
    const { keeper, logs, runs } = await setup({ exit: 5 });

    await keeper.keep([{ sound: "welcome", volume: 0.4 }]);
    await keeper.keep([{ sound: "welcome", volume: 0.4 }]);

    expect(keeper.ready("welcome", 0.4)).toBeUndefined();
    expect(logs).toStrictEqual([
      "sound-file-failed sound=welcome reason=grant",
      "sound-file-failed sound=welcome reason=grant",
    ]);
    expect(runs).toHaveLength(2);
  });

  it("is not ready when the file cannot be written, and grants nothing", async () => {
    const files: BinaryFiles = {
      ...nodeBinaryFiles,
      write: () => Promise.reject(new Error("EACCES: C:\\Users\\ada\\x.wav")),
    };
    const { keeper, logs, runs } = await setup({ files });

    await keeper.keep([{ sound: "welcome", volume: 1 }]);

    expect([keeper.ready("welcome", 1), logs, runs]).toStrictEqual([
      undefined,
      ["sound-file-failed sound=welcome reason=write"],
      [],
    ]);
  });

  it("writes again a file whose content is not what its name says, as a cut-short write leaves", async () => {
    const { keeper, folder } = await setup();
    const expected = scaleWav(await bundled("welcome"), 1);
    const file = path.join(folder, `welcome-100-${hashOf(expected)}.wav`);

    await nodeBinaryFiles.makeFolder(folder);
    await writeFile(file, expected.subarray(0, 100));
    await keeper.keep([{ sound: "welcome", volume: 1 }]);

    const written = await readFile(file);

    expect(new Uint8Array(written)).toStrictEqual(expected);
  });

  it("removes at launch only its own files the settings no longer name, leaving anything else", async () => {
    const { keeper, folder, names } = await setup();
    const foreign = [
      "Meru Dev Welcome 40% 1a2b3c4d.wav",
      "chime-40-1a2b3c4d.wav",
      "welcome-40-1a2b3c4d.wav.bak",
      "welcome-40-1a2b3c4.wav",
      "notes.txt",
    ];

    await nodeBinaryFiles.makeFolder(folder);
    await Promise.all(
      [...foreign, "welcome-40-1a2b3c4d.wav", "nod-100-00000000.wav"].map(
        (name) => writeFile(path.join(folder, name), "")
      )
    );

    await keeper.keep([{ sound: "welcome", volume: 0.4 }]);
    await keeper.removeUnused();

    await expect(names()).resolves.toStrictEqual(
      [...foreign, path.basename(keeper.ready("welcome", 0.4) ?? "")].toSorted()
    );
  });

  it("keeps every file named during the run, a volume since changed too", async () => {
    const { keeper, unhashed } = await setup();

    await keeper.keep([{ sound: "welcome", volume: 0.4 }]);
    await keeper.keep([{ sound: "welcome", volume: 0.6 }]);
    await keeper.removeUnused();

    await expect(unhashed()).resolves.toStrictEqual([
      "welcome-40",
      "welcome-60",
    ]);
  });

  it("removes only after what was asked before it is written", async () => {
    const { keeper, unhashed } = await setup();

    void keeper.keep([{ sound: "welcome", volume: 1 }]);
    await keeper.removeUnused();

    await expect(unhashed()).resolves.toStrictEqual(["welcome-100"]);
  });
});
