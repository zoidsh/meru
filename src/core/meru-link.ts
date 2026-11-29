import { appForUrl } from "./apps.ts";
import type { App } from "./apps.ts";
import { isMailtoUrl, MAILTO_MAX_LENGTH } from "./mailto.ts";

const MERU_PREFIX = "meru://";

/** Gmail's ids in a view's hash, the hex and the newer forms alike. */
const MESSAGE_ID = /^[\dA-Za-z]{15,100}$/u;

// One address, nothing that would end a path segment or a query.
const ADDRESS = /^[^\s"#%/:<>?@\\]+@[^\s"#%/:<>?@\\]+\.[^\s"#%/:<>?@\\]+$/u;

const ADDRESS_MAX_LENGTH = 254;

// oxlint-disable-next-line no-control-regex -- control characters are what it finds
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F]/u;

/**
 * Gmail's hash views whose name is followed by a query or a label before
 * the message: `#search/<query>/<id>`, `#label/<name>/<id>`.
 */
const QUERY_VIEWS: ReadonlySet<string> = new Set([
  "search",
  "advanced-search",
  "label",
  "category",
  "section_query",
  "circle",
]);

/** Why an incoming link is not acted on, for the log. */
export type RefusedReason =
  | "scheme"
  | "malformed"
  | "route"
  | "address"
  | "message-id"
  | "query"
  | "url"
  | "not-google-app";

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
 * A URL Meru shows in a tab: on the exact origin of an app the registry
 * claims, which in a release is `https:` alone, with no credentials.
 */
const appUrl = (apps: readonly App[], url: string) => {
  const parsed = URL.parse(url);

  if (!parsed || parsed.username !== "" || parsed.password !== "") {
    return;
  }

  // Content Google serves to download or embed, never an app's page: a link
  // from outside must not start a download.
  if (parsed.hostname.endsWith(".usercontent.google.com")) {
    return;
  }

  return appForUrl(apps, parsed.href) ? parsed.href : undefined;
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
  const opened = parameters.getAll("url");

  if (opened.length !== 1 || [...parameters.keys()].length !== 1) {
    return refused("query");
  }

  const target = appUrl(apps, opened[0] ?? "");

  if (target === undefined) {
    return refused("not-google-app");
  }

  return {
    kind: "open",
    url: target,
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
 * A web link, as the system sends one when Meru is its browser: a URL of an
 * app Meru shows, a Google link written `http://` taken as the `https://`
 * one every app redirects to, as v3 does.
 */
const readWebLink = (url: string, apps: readonly App[]): IncomingLink => {
  const target =
    appUrl(apps, url) ??
    (url.toLowerCase().startsWith("http://")
      ? appUrl(apps, `https://${url.slice("http://".length)}`)
      : undefined);

  return target === undefined
    ? refused("not-google-app")
    : { kind: "open", url: target, web: true };
};

/**
 * What a link the system hands Meru asks for, read strictly, since it is
 * outside input: an address must be one, a message id Gmail's shape, and a
 * URL to open one of `apps`, the registry's. `meru://<address>/message/<id>`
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
export const messageIdOf = (url: string) => {
  const hash = URL.parse(url)?.hash ?? "";
  const [path = ""] = hash.slice(1).split("?", 1);
  const segments = path.split("/");
  const at = QUERY_VIEWS.has(segments[0] ?? "") ? 2 : 1;
  const id = segments[at];

  return segments.length === at + 1 && id !== undefined && MESSAGE_ID.test(id)
    ? id
    : undefined;
};

/** The `meru://` link of a message of the account at `address`. */
export const messageLink = (address: string, messageId: string) =>
  `${MERU_PREFIX}${address.toLowerCase()}/message/${messageId}`;

/** The hash Gmail opens a message at, as v3 sets it. */
export const messageHash = (messageId: string) => `#inbox/${messageId}`;
