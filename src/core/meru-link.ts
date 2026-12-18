import { appForUrl } from "./apps.ts";
import type { App } from "./apps.ts";
import { MESSAGE_ID, messageIdOfHash } from "./gmail-view.ts";
import { isMailtoUrl, MAILTO_MAX_LENGTH } from "./mailto.ts";

const MERU_PREFIX = "meru://";

// One address, nothing that would end a path segment or a query.
const ADDRESS = /^[^\s"#%/:<>?@\\]+@[^\s"#%/:<>?@\\]+\.[^\s"#%/:<>?@\\]+$/u;

const ADDRESS_MAX_LENGTH = 254;

// oxlint-disable-next-line no-control-regex -- control characters are what it finds
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F]/u;

/** Why an incoming link is not acted on, for the log. */
export type RefusedReason =
  | "scheme"
  | "malformed"
  | "route"
  | "address"
  | "message-id"
  | "query"
  | "not-google-app"
  | "not-app-path";

/**
 * What a link the system hands Meru asks for: an email to write, a message
 * of an account to show, a Google URL to open in a tab (in the account an
 * address names, else the selected profile), or nothing, with why.
 */
export type IncomingLink =
  | { kind: "mailto"; url: string }
  | { kind: "message"; address: string; messageId: string }
  | {
      kind: "open";
      url: string;
      address?: string;
      /** A web link the system sent, rather than a `meru://` one. */
      web: boolean;
    }
  | { kind: "refused"; reason: RefusedReason };

/** A link that shows a message or opens a Google URL. */
export type MeruLinkTarget = Extract<
  IncomingLink,
  { kind: "message" | "open" }
>;

const refused = (reason: RefusedReason): IncomingLink => ({
  kind: "refused",
  reason,
});

/**
 * The URL a link from outside may open: a page the app claiming it lists
 * for its origin (`links` in the registry), rebuilt from that page's path
 * (or the one it opens in its place), the parameters it keeps and the hash
 * it keeps, and nothing else.
 */
const appLinkUrl = (
  apps: readonly App[],
  url: string
): { url: string } | { reason: RefusedReason } => {
  const parsed = URL.parse(url);
  const app =
    parsed && parsed.username === "" && parsed.password === ""
      ? appForUrl(apps, parsed.href)
      : undefined;

  if (!parsed || !app) {
    return { reason: "not-google-app" };
  }

  const page = app.claims
    .filter((claim) => claim.origin === parsed.origin)
    .flatMap((claim) => claim.links ?? [])
    .find((link) => link.path.test(parsed.pathname));

  if (!page) {
    return { reason: "not-app-path" };
  }

  const kept = new URLSearchParams();

  for (const [name, shape] of Object.entries(page.query ?? {})) {
    const [value, ...more] = parsed.searchParams.getAll(name);

    if (value !== undefined && more.length === 0 && shape.test(value)) {
      kept.set(name, value);
    }
  }

  if (page.required?.some((name) => !kept.has(name))) {
    return { reason: "not-app-path" };
  }

  const query = kept.size > 0 ? `?${kept.toString()}` : "";
  const hash = page.hash?.(parsed.hash) ? parsed.hash : "";

  return {
    url: `${parsed.origin}${page.opens ?? parsed.pathname}${query}${hash}`,
  };
};

/** The segment's address, lowercased, if it is one. */
const addressOf = (segment: string) => {
  let decoded: string;

  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return;
  }

  return decoded.length <= ADDRESS_MAX_LENGTH && ADDRESS.test(decoded)
    ? decoded.toLowerCase()
    : undefined;
};

/** `<address>/message/<id>`, with no query. */
const readMessage = (
  address: string,
  rest: readonly string[],
  query: string | undefined
): IncomingLink => {
  const [id, ...more] = rest;

  if (id === undefined || more.length > 0) {
    return refused("route");
  }

  if (!MESSAGE_ID.test(id)) {
    return refused("message-id");
  }

  return query === undefined
    ? { kind: "message", address, messageId: id }
    : refused("query");
};

/** `[<address>/]open?url=<encoded URL>`, the one parameter. */
const readOpen = (
  address: string | undefined,
  query: string | undefined,
  apps: readonly App[]
): IncomingLink => {
  const parameters = new URLSearchParams(query ?? "");
  const names = [...parameters.keys()];

  if (names.length !== 1 || names[0] !== "url") {
    return refused("query");
  }

  const url = parameters.get("url") ?? "";

  // A link that names no URL is no link, so it is not told of.
  if (!URL.canParse(url)) {
    return refused("malformed");
  }

  const target = appLinkUrl(apps, url);

  if ("reason" in target) {
    return refused(target.reason);
  }

  return {
    kind: "open",
    url: target.url,
    web: false,
    ...(address !== undefined && { address }),
  };
};

const readMeruLink = (url: string, apps: readonly App[]): IncomingLink => {
  const body = url.slice(MERU_PREFIX.length);
  const queryAt = body.indexOf("?");
  const path = queryAt === -1 ? body : body.slice(0, queryAt);
  const query = queryAt === -1 ? undefined : body.slice(queryAt + 1);
  // Windows can add a slash to the end of a link it hands over.
  const segments = path.replace(/\/$/u, "").split("/");
  // A link router may have encoded the address's `@`.
  const named = /@|%40/iu.test(segments[0] ?? "");
  const address = named ? addressOf(segments[0] ?? "") : undefined;

  if (named && address === undefined) {
    return refused("address");
  }

  const [route, ...rest] = named ? segments.slice(1) : segments;

  if (route === "message" && address !== undefined) {
    return readMessage(address, rest, query);
  }

  return route === "open" && rest.length === 0
    ? readOpen(address, query, apps)
    : refused("route");
};

/**
 * A web link, as the system sends one when Meru is its browser, read as an
 * open link's URL is; a Google link written `http://` that names no app is
 * taken as the `https://` one every app redirects to, as v3 does.
 */
const readWebLink = (url: string, apps: readonly App[]): IncomingLink => {
  const asGiven = appLinkUrl(apps, url);
  const target =
    "reason" in asGiven &&
    asGiven.reason === "not-google-app" &&
    url.toLowerCase().startsWith("http://")
      ? appLinkUrl(apps, `https://${url.slice("http://".length)}`)
      : asGiven;

  return "reason" in target
    ? refused(target.reason)
    : { kind: "open", url: target.url, web: true };
};

/**
 * What a link the system hands Meru asks for, read strictly, since it is
 * outside input: an address must be one, a message id Gmail's shape, and a
 * URL to open a page an app of `apps` lists. `meru://<address>/message/<id>`
 * and `meru://[<address>/]open?url=<encoded URL>` are v3's forms, kept so
 * the links people saved keep working.
 */
export const readIncomingLink = (
  url: string,
  apps: readonly App[]
): IncomingLink => {
  if (isMailtoUrl(url)) {
    return { kind: "mailto", url };
  }

  if (
    url.length > MAILTO_MAX_LENGTH ||
    !url.isWellFormed() ||
    CONTROL_CHARACTERS.test(url)
  ) {
    return refused("malformed");
  }

  if (url.startsWith(MERU_PREFIX)) {
    return readMeruLink(url, apps);
  }

  return /^https?:\/\//iu.test(url)
    ? readWebLink(url, apps)
    : refused("scheme");
};

/**
 * The message a Gmail page at `url` shows, by its hash: the last segment of
 * `#<view>/<id>`, or of `#search/<query>/<id>` and the other views with a
 * query or name; nothing for a list.
 */
export const messageIdOf = (url: string) =>
  messageIdOfHash(URL.parse(url)?.hash ?? "");

/** The `meru://` link of a message of the account at `address`. */
export const messageLink = (address: string, messageId: string) =>
  `${MERU_PREFIX}${address.toLowerCase()}/message/${messageId}`;

/** The hash Gmail opens a message at, as v3 sets it. */
export const messageHash = (messageId: string) => `#inbox/${messageId}`;
