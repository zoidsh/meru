import path from "node:path";

import type { Log } from "#core/log.ts";
import {
  createSenderIconFetcher,
  createSenderIconStore,
} from "#platform/sender-icons.ts";

import { SENDER_ICONS_FOLDER, createSenderIcons } from "../sender-icons.ts";
import { senderIconService } from "./test-build.ts";

/**
 * The icons of senders' domains, fetched with nothing of any profile and kept
 * in the user data folder, where a reset wipes them.
 */
export const wireSenderIcons = ({
  userDataPath,
  log,
}: {
  userDataPath: string;
  log: Log;
}) =>
  createSenderIcons({
    fetcher: createSenderIconFetcher(),
    store: createSenderIconStore(path.join(userDataPath, SENDER_ICONS_FOLDER)),
    service: senderIconService(),
    log,
  });
