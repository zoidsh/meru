/**
 * The entries of a stored list that a page lists, each with its index in
 * the list, in order: those `readable` reads, an id's first only. The rest
 * are hidden and kept where they are.
 */
export const listedEntries = <Entry extends { id: string }>(
  entries: readonly unknown[],
  readable: (entry: unknown) => Entry | undefined
) => {
  const ids = new Set<string>();

  return entries.flatMap((stored, index) => {
    const entry = readable(stored);

    if (!entry || ids.has(entry.id)) {
      return [];
    }

    ids.add(entry.id);

    return [{ index, entry }];
  });
};

/**
 * A stored list with its listed entry `id` moved to `toIndex` among the
 * listed ones, the hidden entries keeping their places among their
 * neighbors. The moved entry is taken out, then put just before the listed
 * entry now at `toIndex` in the listed order without it, or, past that
 * order's end, just after its last. Nothing for an id not listed, a move to
 * the place it holds or one outside the list.
 */
export const moveListed = <Entry extends { id: string }>(
  entries: readonly unknown[],
  readable: (entry: unknown) => Entry | undefined,
  id: string,
  toIndex: number
): unknown[] | undefined => {
  const shown = listedEntries(entries, readable);
  const listed = shown.map(({ index }) => index);
  const from = shown.findIndex(({ entry }) => entry.id === id);
  const at = listed[from];

  if (
    at === undefined ||
    !Number.isInteger(toIndex) ||
    toIndex < 0 ||
    toIndex >= listed.length ||
    toIndex === from
  ) {
    return;
  }

  const rest = entries.toSpliced(at, 1);
  const others = listed
    .filter((index) => index !== at)
    .map((index) => (index > at ? index - 1 : index));
  const before = others[toIndex];
  const last = others.at(-1);
  const place = before ?? (last === undefined ? 0 : last + 1);

  return rest.toSpliced(place, 0, entries[at]);
};
