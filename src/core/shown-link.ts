/** A link as a person is shown it, in two parts: the start is the last to be cut. */
export interface ShownLink {
  /** The scheme and host, whole but for a host past the length allowed. */
  origin: string;
  /** The path, query and fragment, or the whole of a URL with no host. */
  rest: string;
}

const cutMiddle = (text: string, length: number) => {
  const characters = [...text];

  if (characters.length <= length) {
    return text;
  }

  const kept = Math.max(length - 1, 0);
  const head = Math.ceil(kept / 2);
  const tail = kept - head;

  return `${characters.slice(0, head).join("")}…${tail > 0 ? characters.slice(-tail).join("") : ""}`;
};

/** Keeps a host's end, where the name it is registered under is. */
const cutStart = (text: string, length: number) => {
  const characters = [...text];

  return characters.length <= length
    ? text
    : `…${characters.slice(1 - length).join("")}`;
};

/**
 * `url` in at most `length` characters, cut between characters, never inside
 * one written with two code units.
 *
 * The host is what says where a link really goes, so it is never cut for the
 * path's sake, and a user name and password before it, which can pose as
 * another host (`https://google.com@evil.example/`), are left out.
 */
export const shownLink = (url: string, length: number): ShownLink => {
  const parsed = URL.parse(url);

  // Nothing to keep whole in `mailto:`, `tel:` or `data:`.
  if (!parsed || parsed.host === "") {
    return { origin: "", rest: cutMiddle(url, length) };
  }

  const scheme = `${parsed.protocol}//`;
  // Two characters stay for the path, "/…", however long the host.
  const origin = `${scheme}${cutStart(parsed.host, length - scheme.length - 2)}`;

  return {
    origin,
    rest: cutMiddle(
      `${parsed.pathname}${parsed.search}${parsed.hash}`,
      length - [...origin].length
    ),
  };
};
