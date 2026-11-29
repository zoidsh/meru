import { appForUrl } from "./apps.ts";
import type { App } from "./apps.ts";
import { isMailtoUrl, MAILTO_MAX_LENGTH } from "./mailto.ts";

const MERU_PREFIX = "meru://";

/**
 * Gmail's ids in a view's hash (`FMfcg…`, `Ktbx…`, `Qgrc…`). A thread's
 * legacy hex id is none: Gmail opens `#inbox/<hex>` to its list with nothing
 * said, and v3's links never held one, since v3 took the id from the view's
 * URL as this does.
 */
const MESSAGE_ID = /^(?![\dA-Fa-f]+$)[\dA-Za-z]{15,100}$/u;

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
  | "not-google-app"
  | "not-gmail-app";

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

/** The message a Gmail view's hash names, as `messageIdOf` reads it. */
const messageIdOfHash = (hash: string) => {
  const [path = ""] = hash.slice(1).split("?", 1);
  const segments = path.split("/");
  const at = QUERY_VIEWS.has(segments[0] ?? "") ? 2 : 1;
  const id = segments[at];

  return segments.length === at + 1 && id !== undefined && MESSAGE_ID.test(id)
    ? id
    : undefined;
};

// Gmail's own app, `/mail/` or `/mail/u/<n>/`; any other path on its
// origin, such as `/mail/logout` or `/url?q=`, is no place for a link.
const GMAIL_APP_PATH = /^\/mail\/(?:u\/\d+\/)?$/u;

/** A view by its name alone, as `#inbox` or `#starred`. */
const VIEW_HASH = /^#[A-Za-z]+$/u;

/**
 * The Gmail URL a link from outside may open: Gmail's app on its home's
 * origin, with no query, which is how Gmail's own commands (`?logout`,
 * `?view=att`, `?view=cm`) and redirectors are kept out, and a hash kept only
 * as a view's name or a message's. Every other app waits for a guard on a
 * tab's own navigations, since a redirector or a sign-out path on an app's
 * origin would otherwise take its tab anywhere.
 */
const gmailUrl = (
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

  if (
    app.id !== "gmail" ||
    parsed.origin !== URL.parse(app.home)?.origin ||
    !GMAIL_APP_PATH.test(parsed.pathname) ||
    parsed.search !== ""
  ) {
    return { reason: "not-gmail-app" };
  }

  const { hash } = parsed;
  const kept =
    VIEW_HASH.test(hash) ||
    (!hash.includes("?") && messageIdOfHash(hash) !== undefined);

  return { url: `${parsed.origin}${parsed.pathname}${kept ? hash : ""}` };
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

  const target = gmailUrl(apps, parameters.get("url") ?? "");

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
  const asGiven = gmailUrl(apps, url);
  const target =
    "reason" in asGiven &&
    asGiven.reason === "not-google-app" &&
    url.toLowerCase().startsWith("http://")
      ? gmailUrl(apps, `https://${url.slice("http://".length)}`)
      : asGiven;

  return "reason" in target
    ? refused(target.reason)
    : { kind: "open", url: target.url, web: true };
};

/**
 * What a link the system hands Meru asks for, read strictly, since it is
 * outside input: an address must be one, a message id Gmail's shape, and a
 * URL to open Gmail's app on the origin `apps` gives it. `meru://<address>/message/<id>`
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
