import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";

/** The calls that keep files of bytes, taken as an argument so tests can fake them. */
export interface BinaryFiles {
  /** Rejects when the file cannot be read, with `ENOENT` when it is not there. */
  read: (path: string) => Promise<Uint8Array>;
  /** Flushed to the disk before it resolves. */
  write: (path: string, contents: Uint8Array) => Promise<void>;
  /** The folder and any parent missing; nothing when it is there. */
  makeFolder: (path: string) => Promise<void>;
  /** The names a folder holds. */
  list: (path: string) => Promise<string[]>;
  /** Resolves when there was nothing to remove. */
  remove: (path: string) => Promise<void>;
}

export const nodeBinaryFiles: BinaryFiles = {
  read: readFile,
  write: (path, contents) => writeFile(path, contents, { flush: true }),
  makeFolder: async (path) => {
    await mkdir(path, { recursive: true });
  },
  list: (path) => readdir(path),
  remove: (path) => rm(path, { force: true }),
};
