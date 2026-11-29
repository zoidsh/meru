import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

import { session } from "electron";
import type { Session } from "electron";

/** What the favicon service answered: its status and its body. */
export interface SenderIconAnswer {
  status: number;
  body: Uint8Array;
}

export interface SenderIconFetcher {
  /** Rejects when no answer came, in time or at all. */
  fetch: (url: string) => Promise<SenderIconAnswer>;
}

/**
 * No `persist:` prefix, so the session lives in memory alone and holds
 * nothing of any profile's, nor anything across runs.
 */
const PARTITION = "sender-icons";

const TIMEOUT_MS = 10_000;

let iconSession: Session | undefined;

/**
 * Asks through a session of its own with no cache, and omits credentials,
 * which Chromium takes as no cookie sent or stored and no HTTP
 * authentication: the request carries nothing of the person, a profile or
 * the install beyond what any HTTPS request does.
 */
export const createSenderIconFetcher = (): SenderIconFetcher => ({
  fetch: async (url) => {
    iconSession ??= session.fromPartition(PARTITION, { cache: false });

    const response = await iconSession.fetch(url, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    return {
      status: response.status,
      body: new Uint8Array(await response.arrayBuffer()),
    };
  },
});

/** One answer kept on disk: its file's name and when it was written. */
export interface KeptSenderIcon {
  name: string;
  at: number;
}

/**
 * The answers kept on disk, one file each, named by the caller; an empty
 * file is an answer with no icon.
 */
export interface SenderIconStore {
  list: () => Promise<KeptSenderIcon[]>;
  /** Nothing when the file is not there. */
  read: (name: string) => Promise<Uint8Array | undefined>;
  /** Written beside the file and renamed over it, so a crash leaves one whole. */
  write: (name: string, bytes: Uint8Array) => Promise<void>;
  remove: (name: string) => Promise<void>;
}

const isMissing = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

/** A name the caller gives, a digest in hex; nothing else in the folder is the store's. */
const KEPT_NAME = /^[0-9a-f]{64}$/u;

export const createSenderIconStore = (folder: string): SenderIconStore => ({
  list: async () => {
    let names: string[];

    try {
      names = await readdir(folder);
    } catch (error) {
      if (isMissing(error)) {
        return [];
      }

      throw error;
    }

    const kept = await Promise.all(
      names
        .filter((name) => KEPT_NAME.test(name))
        .map(async (name) => {
          try {
            const { mtimeMs } = await stat(path.join(folder, name));

            return [{ name, at: mtimeMs }];
          } catch {
            // Gone since the folder was read.
            return [];
          }
        })
    );

    return kept.flat();
  },
  read: async (name) => {
    try {
      return new Uint8Array(await readFile(path.join(folder, name)));
    } catch (error) {
      if (isMissing(error)) {
        return;
      }

      throw error;
    }
  },
  write: async (name, bytes) => {
    const file = path.join(folder, name);

    await mkdir(folder, { recursive: true });
    await writeFile(`${file}.tmp`, bytes);
    await rename(`${file}.tmp`, file);
  },
  remove: (name) => rm(path.join(folder, name), { force: true }),
});
