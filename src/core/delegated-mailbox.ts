/**
 * A mailbox someone delegated to the account, which Gmail shows at
 * `/mail/u/0/d/<id>` and its account menu opens as a window, as v3 read it.
 * Only the owner's account index, `u/0`, is known to carry one.
 */
const DELEGATED_PREFIX = "/mail/u/0/d/";

/**
 * An id kept to what a path segment holds unescaped, never `.` or `..`,
 * since a stored one is built into the tab's URL.
 */
export const DELEGATED_ID = String.raw`[\w~-][\w.~-]{0,255}`;

const ID_SHAPE = new RegExp(`^${DELEGATED_ID}$`, "u");

export const isDelegatedAccountId = (value: unknown): value is string =>
  typeof value === "string" && ID_SHAPE.test(value);

/** The delegated mailbox's id the path is in, of a known shape, if any. */
const delegatedIdOf = (pathname: string) => {
  if (!pathname.startsWith(DELEGATED_PREFIX)) {
    return;
  }

  const [id] = pathname.slice(DELEGATED_PREFIX.length).split("/", 1);

  return isDelegatedAccountId(id) ? id : undefined;
};

/**
 * Whether a window Gmail's page asks for is a delegated mailbox's root,
 * which its account menu opens and Meru loads in Gmail's tab. Its pop-outs
 * sit under the same path, `/popout` after the id or a `view` asked for
 * (assumed from the owner's, unprobed), and stay windows.
 */
export const isDelegatedRoot = (url: URL) =>
  !url.searchParams.has("view") &&
  /^[^/]+\/?$/u.test(url.pathname.slice(DELEGATED_PREFIX.length)) &&
  delegatedIdOf(url.pathname) !== undefined;

/**
 * The owner's own mail, known for certain to be no delegated mailbox. Any
 * other shape, such as `/mail/u/1/`, `/mail/b/<n>/u/0/` or `/mail/mu/`,
 * could be one Meru has not seen, so it clears nothing.
 */
const OWNER_MAIL = /^\/(?:mail\/?|mail\/u\/0(?:\/.*)?)?$/u;

/**
 * What a full load the profile's Gmail tab committed at `url` says of the
 * mailbox it shows: a delegated one by its id, the owner's (`undefined`),
 * or nothing, for a page off Gmail's mail, such as sign-in or another site,
 * which leaves the stored one as it is. So a mailbox the account cannot
 * open, which Gmail sends back to the owner's, is never kept.
 */
export const landedMailbox = (
  url: string,
  gmailOrigin: string
): { delegatedAccountId: string | undefined } | undefined => {
  const parsed = URL.parse(url);

  if (parsed?.origin !== gmailOrigin) {
    return;
  }

  const delegated = delegatedIdOf(parsed.pathname);

  if (delegated !== undefined) {
    return { delegatedAccountId: delegated };
  }

  return OWNER_MAIL.test(parsed.pathname) &&
    !parsed.pathname.startsWith(DELEGATED_PREFIX)
    ? { delegatedAccountId: undefined }
    : undefined;
};

/** Gmail's home on `home`'s origin, the delegated mailbox's while there is one. */
export const mailboxHome = (home: string, delegatedAccountId?: string) =>
  delegatedAccountId === undefined
    ? home
    : `${new URL(home).origin}${DELEGATED_PREFIX}${delegatedAccountId}`;
