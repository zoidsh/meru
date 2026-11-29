import { createHash } from "node:crypto";

import { Semaphore, debounce } from "es-toolkit";

import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import {
  SENDER_ICON_LIMIT,
  SENDER_ICON_MAX_AGE_MS,
  isSenderDomain,
  senderIconType,
  senderIconUrl,
} from "#core/sender-icons.ts";
import type {
  SenderIconFetcher,
  SenderIconStore,
} from "#platform/sender-icons.ts";

/** The folder in the user data folder that keeps the answers, which a reset wipes. */
export const SENDER_ICONS_FOLDER = "Sender Icons";

/** A domain with no answer, none at all or a server's error, is asked again after this, within the run. */
const RETRY_AFTER_MS = 60 * 60 * 1000;

/** No favicon is this large; a body that is counts as no icon. */
const MAX_ICON_BYTES = 64 * 1024;

/** How long the listeners wait for more icons, so a page's many arrive as one. */
const CHANGE_WAIT_MS = 100;

const NONE = new Uint8Array();

/** A domain's file on disk, never the domain itself. */
export const senderIconFileName = (domain: string) =>
  createHash("sha256").update(domain).digest("hex");

export interface SenderIconsDeps {
  fetcher: SenderIconFetcher;
  store: SenderIconStore;
  /** The favicon service, or the suite's stand-in for it. */
  service: string;
  log: Log;
  now?: () => number;
  /** How many domains are asked at once. */
  concurrency?: number;
  /** How many domains' answers are kept on disk. */
  limit?: number;
}

const dataUrl = (bytes: Uint8Array) => {
  const type =
    bytes.length <= MAX_ICON_BYTES ? senderIconType(bytes) : undefined;

  return type && `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
};

/**
 * The icon of each sender's domain, as a data URL: asked of the favicon
 * service once per domain, its answer, an icon or none, kept on disk under a
 * digest of the domain for 30 days, the oldest going past `limit`. A failure
 * is asked again within the run after an hour, never kept. Nothing about a
 * domain is logged.
 */
export const createSenderIcons = ({
  fetcher,
  store,
  service,
  log,
  now = Date.now,
  concurrency = 4,
  limit = SENDER_ICON_LIMIT,
}: SenderIconsDeps) => {
  /** Each domain's answer read this run, by domain. */
  const answers = new Map<string, { url: string | undefined; at: number }>();
  const failedUntil = new Map<string, number>();
  const loading = new Map<string, Promise<void>>();
  const listeners = new Set<() => void>();
  const asking = new Semaphore(concurrency);
  let kept: Promise<Map<string, number>> | undefined;

  const notify = debounce(() => {
    for (const listener of listeners) {
      listener();
    }
  }, CHANGE_WAIT_MS);

  const fresh = (at: number) => now() - at < SENDER_ICON_MAX_AGE_MS;

  const listKept = async () => {
    try {
      const files = await store.list();

      return new Map(files.map(({ name, at }) => [name, at]));
    } catch (error) {
      log("sender-icons-list-failed", { error: scrub.code(error) });

      return new Map<string, number>();
    }
  };

  /** When each kept file was written, by its name, read from the disk once. */
  const keptFiles = () => {
    kept ??= listKept();

    return kept;
  };

  const remember = (domain: string, url: string | undefined, at: number) => {
    const before = answers.get(domain)?.url;

    answers.set(domain, { url, at });

    if (url !== before) {
      notify();
    }
  };

  /** The body of the service's answer, empty for none, or `failed`. */
  const ask = async (domain: string) => {
    await asking.acquire();

    try {
      const { status, body } = await fetcher.fetch(
        senderIconUrl(service, domain)
      );

      if (status >= 500 || status === 429) {
        return "failed";
      }

      return status === 200 ? body : NONE;
    } catch {
      return "failed";
    } finally {
      asking.release();
    }
  };

  /** Removes the oldest files past the limit, and their answers from memory. */
  const prune = async (files: Map<string, number>) => {
    if (files.size <= limit) {
      return;
    }

    const oldest = new Set(
      [...files]
        .toSorted(([, a], [, b]) => a - b)
        .slice(0, files.size - limit)
        .map(([name]) => name)
    );

    for (const name of oldest) {
      files.delete(name);
    }

    for (const domain of answers.keys()) {
      if (oldest.has(senderIconFileName(domain))) {
        answers.delete(domain);
      }
    }

    await Promise.all([...oldest].map((name) => store.remove(name)));
  };

  const load = async (domain: string) => {
    const name = senderIconFileName(domain);
    const files = await keptFiles();
    const at = files.get(name);

    if (at !== undefined && fresh(at)) {
      try {
        const bytes = await store.read(name);

        if (bytes) {
          remember(domain, dataUrl(bytes), at);

          return;
        }
      } catch (error) {
        log("sender-icon-read-failed", { error: scrub.code(error) });
      }
    }

    const body = await ask(domain);

    if (body === "failed") {
      failedUntil.set(domain, now() + RETRY_AFTER_MS);

      return;
    }

    const url = dataUrl(body);
    const fetchedAt = now();

    remember(domain, url, fetchedAt);

    try {
      await store.write(name, url ? body : NONE);
      files.set(name, fetchedAt);
      await prune(files);
    } catch (error) {
      log("sender-icon-write-failed", { error: scrub.code(error) });
    }
  };

  return {
    /**
     * The icons known now of `domains`, by domain; each domain not yet known,
     * or kept past its 30 days, is asked for, and the listeners are told as
     * icons arrive. A domain that is no host name is never asked.
     */
    icons: (domains: Iterable<string>) => {
      const found = new Map<string, string>();

      for (const domain of domains) {
        if (!isSenderDomain(domain)) {
          continue;
        }

        const answer = answers.get(domain);

        if (answer?.url) {
          found.set(domain, answer.url);
        }

        if (
          (answer && fresh(answer.at)) ||
          loading.has(domain) ||
          (failedUntil.get(domain) ?? 0) > now()
        ) {
          continue;
        }

        loading.set(
          domain,
          load(domain).finally(() => {
            loading.delete(domain);
          })
        );
      }

      return found;
    },
    /** Told, a moment after, when an icon arrived or changed. */
    onChange: (listener: () => void) => {
      listeners.add(listener);
    },
  };
};

export type SenderIcons = ReturnType<typeof createSenderIcons>;
