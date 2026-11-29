/** Gmail's ids in a view's hash, the hex and the newer forms alike. */
export const MESSAGE_ID = /^[\dA-Za-z]{15,100}$/u;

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

/** A view by its name alone, as `#inbox` or `#starred`. */
const VIEW_HASH = /^#[A-Za-z]+$/u;

/**
 * The message a Gmail view's hash names: the last segment of `#<view>/<id>`,
 * or of `#search/<query>/<id>` and the other views with a query or name; a
 * query after `?` is ignored.
 */
export const messageIdOfHash = (hash: string) => {
  const [path = ""] = hash.slice(1).split("?", 1);
  const segments = path.split("/");
  const at = QUERY_VIEWS.has(segments[0] ?? "") ? 2 : 1;
  const id = segments[at];

  return segments.length === at + 1 && id !== undefined && MESSAGE_ID.test(id)
    ? id
    : undefined;
};

/**
 * Whether a link from outside keeps the hash it gives Gmail: a view's name,
 * or a message by the same checks as Copy Message Link's id, with no `?`.
 */
export const isViewHash = (hash: string) =>
  VIEW_HASH.test(hash) ||
  (!hash.includes("?") && messageIdOfHash(hash) !== undefined);
