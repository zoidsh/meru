import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { recordInto, silentLog } from "#core/log.fake.ts";
import type { PathOpener } from "#platform/path-opener.ts";
import { createTextFile } from "#platform/text-file.ts";
import type { FileStatus, TextFile } from "#platform/text-file.ts";

import {
  USER_STYLES_FILE_NAME,
  USER_STYLES_WARN_BYTES,
  createUserStyles,
  createUserStylesFile,
} from "./user-styles.ts";

const folders: string[] = [];

const fileWith = async (contents?: string | Buffer) => {
  const folder = await mkdtemp(path.join(tmpdir(), "meru-user-styles-"));

  folders.push(folder);

  const file = path.join(folder, USER_STYLES_FILE_NAME);

  if (contents !== undefined) {
    await writeFile(file, contents);
  }

  return file;
};

const stylesOf = (file: string) => {
  const logs: string[] = [];
  const read = createUserStyles({
    read: createTextFile(file).read,
    log: recordInto(logs),
  });

  return { read, logs };
};

describe(createUserStyles, () => {
  afterEach(async () => {
    await Promise.all(
      folders.splice(0).map((folder) => rm(folder, { recursive: true }))
    );
  });

  it("gives the file's text as it is now, read afresh each time", async () => {
    const file = await fileWith(".aeN { display: none }");
    const { read, logs } = stylesOf(file);

    await expect(read()).resolves.toBe(".aeN { display: none }");

    await writeFile(file, "/* ünïcode */ a { color: red }");

    await expect(read()).resolves.toBe("/* ünïcode */ a { color: red }");
    expect(logs).toStrictEqual([]);
  });

  it("leaves off a byte order mark at the start, and only there", async () => {
    const { read } = stylesOf(await fileWith("\uFEFFa { color: red }\uFEFF"));

    await expect(read()).resolves.toBe("a { color: red }\uFEFF");
  });

  it("gives nothing, quietly, when there is no file", async () => {
    const { read, logs } = stylesOf(await fileWith());

    await expect(read()).resolves.toBe("");
    expect(logs).toStrictEqual([]);
  });

  it("gives a file far over 256 KB whole, its byte order mark still dropped, and logs nothing", async () => {
    const large = `a{}${"b".repeat(USER_STYLES_WARN_BYTES * 2)}`;
    const { read, logs } = stylesOf(await fileWith(`\uFEFF${large}`));

    await expect(read()).resolves.toBe(large);
    expect(logs).toStrictEqual([]);
  });

  it("gives nothing while the run may not apply them, reading no file, and the file's text again once it may", async () => {
    const file = await fileWith("a { color: red }");
    let allowed = false;
    const reads: string[] = [];
    const read = createUserStyles({
      read: () => {
        reads.push(file);

        return createTextFile(file).read();
      },
      log: silentLog,
      allowed: () => allowed,
    });

    const free = await read();

    allowed = true;

    expect([free, reads.length, await read()]).toStrictEqual([
      "",
      0,
      "a { color: red }",
    ]);
  });

  it("gives nothing for what cannot be read, logging the error's code and not the path", async () => {
    const folder = await fileWith();
    const { read, logs } = stylesOf(path.dirname(folder));

    await expect(read()).resolves.toBe("");
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(/^user-styles-read-failed code=E[A-Z]+$/u);
  });
});

const FILE = "/data/gmail-user-styles.css";

/** Shaped as Node's own, the code on the error, the path in its message. */
const failure = (code: string) =>
  Object.assign(new Error(`${code}: open '${FILE}'`), { code });

/**
 * The file as `TextFile` tells it: its text, a folder in its place or a file
 * Meru may not read. `createFails` and `openFails` fail the next create or
 * open with their code.
 */
const fakeStylesFile = () => {
  const disk = {
    text: undefined as string | undefined,
    folder: false,
    unreadable: false,
    createFails: undefined as string | undefined,
    openFails: undefined as string | undefined,
    revealFails: undefined as string | undefined,
    looks: 0,
  };
  const opened: string[] = [];
  const revealed: string[] = [];
  const file: Pick<TextFile, "path" | "status" | "createIfMissing"> = {
    path: FILE,
    status: () => {
      disk.looks += 1;

      let found: FileStatus = { kind: "missing" };

      if (disk.folder || (disk.text !== undefined && disk.unreadable)) {
        found = { kind: "unreadable" };
      } else if (disk.text !== undefined) {
        found = { kind: "file", size: Buffer.byteLength(disk.text) };
      }

      return Promise.resolve(found);
    },
    createIfMissing: () => {
      if (disk.createFails) {
        return Promise.reject(failure(disk.createFails));
      }

      if (!disk.folder && disk.text === undefined) {
        disk.text = "";
      }

      return Promise.resolve();
    },
  };
  const opener: PathOpener = {
    open: (at) => {
      if (disk.openFails) {
        return Promise.reject(failure(disk.openFails));
      }

      opened.push(at);

      return Promise.resolve();
    },
    reveal: (at) => {
      if (disk.revealFails) {
        return Promise.reject(failure(disk.revealFails));
      }

      revealed.push(at);

      return Promise.resolve();
    },
  };

  return { disk, file, opener, opened, revealed };
};

const stylesFile = (allowed = () => true) => {
  const fake = fakeStylesFile();
  const logs: string[] = [];
  const styles = createUserStylesFile({
    file: fake.file,
    opener: fake.opener,
    allowed,
    log: recordInto(logs),
  });
  let changes = 0;

  styles.onChange(() => {
    changes += 1;
  });

  return { ...fake, styles, logs, changes: () => changes };
};

describe(createUserStylesFile, () => {
  it("creates a missing file empty, then opens it in the editor, each press again", async () => {
    const { styles, disk, opened, revealed } = stylesFile();

    await expect(styles.open("editor")).resolves.toStrictEqual({
      opened: true,
    });
    await expect(styles.open("editor")).resolves.toStrictEqual({
      opened: true,
    });

    expect([disk.text, opened, revealed]).toStrictEqual(["", [FILE, FILE], []]);
  });

  it("shows the file in its folder, created empty first, each press again", async () => {
    const { styles, disk, opened, revealed } = stylesFile();

    await styles.open("folder");
    await styles.open("folder");

    expect([disk.text, opened, revealed]).toStrictEqual(["", [], [FILE, FILE]]);
  });

  it("never writes over a file already there", async () => {
    const { styles, disk, opened } = stylesFile();

    disk.text = "a { color: red }";
    await styles.open("editor");

    expect([disk.text, opened]).toStrictEqual(["a { color: red }", [FILE]]);
  });

  it("opens nothing in the editor for a folder or an unreadable file in its place, and still shows it", async () => {
    const { styles, disk, opened, revealed, logs } = stylesFile();

    disk.folder = true;

    await expect(styles.open("editor")).resolves.toStrictEqual({
      opened: false,
    });
    await expect(styles.open("folder")).resolves.toStrictEqual({
      opened: true,
    });

    disk.folder = false;
    disk.text = "a {}";
    disk.unreadable = true;

    await expect(styles.open("editor")).resolves.toStrictEqual({
      opened: false,
    });
    expect([opened, revealed, logs]).toStrictEqual([
      [],
      [FILE],
      ["user-styles-open-refused", "user-styles-open-refused"],
    ]);
  });

  it("answers a failed create, open or show as not opened, logging the code alone", async () => {
    const { styles, disk, opened, revealed, logs } = stylesFile();

    disk.createFails = "EACCES";

    await expect(styles.open("editor")).resolves.toStrictEqual({
      opened: false,
    });
    expect(disk.text).toBeUndefined();

    disk.createFails = undefined;
    disk.openFails = "ENOEXEC";

    await expect(styles.open("editor")).resolves.toStrictEqual({
      opened: false,
    });

    disk.revealFails = "ENOENT";

    await expect(styles.open("folder")).resolves.toStrictEqual({
      opened: false,
    });
    expect([opened, revealed, logs]).toStrictEqual([
      [],
      [],
      [
        "user-styles-open-failed code=EACCES",
        "user-styles-open-failed code=ENOEXEC",
        "user-styles-open-failed code=ENOENT",
      ],
    ]);
  });

  it("tells none until it looks, then ok, large only past 256 KB, unreadable, and none once removed, telling each change once", async () => {
    const { styles, disk, changes } = stylesFile();
    const seen: [string, number][] = [];
    const look = async () => {
      await styles.refresh();
      seen.push([styles.status(), changes()]);
    };

    disk.text = "a {}";
    seen.push([styles.status(), changes()]);
    await look();
    await look();
    disk.text = "a".repeat(USER_STYLES_WARN_BYTES);
    await look();
    disk.text = "a".repeat(USER_STYLES_WARN_BYTES + 1);
    await look();
    disk.unreadable = true;
    await look();
    disk.text = undefined;
    disk.unreadable = false;
    await look();

    expect(seen).toStrictEqual([
      ["none", 0],
      ["ok", 1],
      ["ok", 1],
      ["ok", 1],
      ["large", 2],
      ["unreadable", 3],
      ["none", 4],
    ]);
  });

  it("looks again after each press, telling the file it created", async () => {
    const { styles, changes } = stylesFile();

    await styles.open("folder");

    expect([styles.status(), changes()]).toStrictEqual(["ok", 1]);
  });

  it("refuses both buttons without Meru Pro, creating, reading and opening nothing, and tells none without looking", async () => {
    let allowed = false;
    const { styles, disk, opened, revealed } = stylesFile(() => allowed);

    disk.text = "a {}";
    await styles.refresh();

    await expect(styles.open("editor")).rejects.toThrow(/Meru Pro/u);
    await expect(styles.open("folder")).rejects.toThrow(/Meru Pro/u);
    expect([styles.status(), disk.looks, opened, revealed]).toStrictEqual([
      "none",
      0,
      [],
      [],
    ]);

    allowed = true;
    await styles.refresh();

    expect(styles.status()).toBe("ok");
  });
});
