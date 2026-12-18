/**
 * A mailbox someone delegated to the account, which Gmail shows at
 * `/mail/u/0/d/<id>` and its account menu opens as a window, as v3 read it.
 * Only the owner's account index, `u/0`, is known to carry one.
 */
const DELEGATED_PREFIX = "/mail/u/0/d/";

/** Where the delegated mailbox's account menu returns to the owner's. */
const OWNER_PATH = "/mail/u/0/";

/**
 * An id kept to what a path segment holds unescaped, never `.` or `..`,
 * since a stored one is built into the tab's URL.
 */
export const DELEGATED_ID = String.raw`[\w~-][\w.~-]{0,255}`;

const ID_SHAPE = new RegExp(`^${DELEGATED_ID}$`, "u");

export const isDelegatedAccountId = (value: unknown): value is string =>
  typeof value === "string" && ID_SHAPE.test(value);

/**
 * The mailbox a window Gmail's page asks for switches its tab to: a
 * delegated one by its id, or the owner's, `undefined`; nothing for any
 * other URL, a delegated one whose id is of no known shape included. Only
 * the mailbox's own root switches, since its pop-outs sit under the same
 * path, `/popout` after the id or a `view` asked for (assumed from the
 * owner's, unprobed), and stay windows.
 */
export const mailboxSwitch = (
  url: URL
): { delegatedAccountId: string | undefined } | undefined => {
  if (url.pathname === OWNER_PATH && !url.search && !url.hash) {
    return { delegatedAccountId: undefined };
  }

  if (
    !url.pathname.startsWith(DELEGATED_PREFIX) ||
    url.searchParams.has("view")
  ) {
    return;
  }

  const id = url.pathname.slice(DELEGATED_PREFIX.length).replace(/\/$/u, "");

  return isDelegatedAccountId(id) ? { delegatedAccountId: id } : undefined;
};

/** Gmail's home on `home`'s origin, the delegated mailbox's while there is one. */
export const mailboxHome = (home: string, delegatedAccountId?: string) =>
  delegatedAccountId === undefined
    ? home
    : `${new URL(home).origin}${DELEGATED_PREFIX}${delegatedAccountId}`;
