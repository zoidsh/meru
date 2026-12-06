/**
 * A stored list with one listed entry moved to `toIndex` among the listed
 * ones. `listed` holds the indexes into `entries` of the entries a page
 * lists, in order; the rest are hidden and keep their places among their
 * neighbors. The moved entry is taken out, then put just before the listed
 * entry now at `toIndex` in the listed order without it, or, past that
 * order's end, just after its last. Nothing for a move to the place it
 * holds or outside the list.
 */
export const moveListed = (
  entries: readonly unknown[],
  listed: readonly number[],
  from: number,
  toIndex: number
): unknown[] | undefined => {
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
