import type { Platform } from "./platform.ts";

/** What access keys read of a native menu item, Electron's template or ours. */
export interface AccessKeyItem {
  label?: string;
  type?: string;
  visible?: boolean;
  submenu?: unknown;
}

interface Letter {
  index: number;
  key: string;
  wordStart: boolean;
}

// A caseless script (CJK, Hangul, Arabic, Hebrew, Thai) is typed through an
// input method or has no key a menu can wait for, so its labels take none.
// A digit is a key on every layout, which keeps For 4 Hours reachable once
// its letters are taken.
const isKeyable = (character: string) =>
  character.toLowerCase() !== character.toUpperCase() ||
  /^[0-9]$/u.test(character);

const isWordCharacter = (character: string) =>
  isKeyable(character) || /\p{L}|\p{N}/u.test(character);

/**
 * The label read as Electron does: `&&` a literal ampersand, `&` before a
 * character that character's mark as the access key.
 */
const readLabel = (label: string) => {
  const letters: Letter[] = [];
  let key: string | undefined;
  let keyIndex: number | undefined;
  let previous = "";
  let index = 0;

  while (index < label.length) {
    const character = String.fromCodePoint(label.codePointAt(index) ?? 0);

    if (character === "&") {
      const next = label[index + 1];

      if (next === "&") {
        previous = "&";
        index += 2;
        continue;
      }

      if (next !== undefined && key === undefined) {
        key = String.fromCodePoint(label.codePointAt(index + 1) ?? 0);
        keyIndex = index;
      }

      index += 1;
      continue;
    }

    if (isKeyable(character)) {
      letters.push({
        index,
        key: character.toLowerCase(),
        wordStart: !isWordCharacter(previous),
      });
    }

    previous = character;
    index += character.length;
  }

  return { letters, key: key?.toLowerCase(), keyIndex };
};

/** The access key a label carries on this platform, lower case, if any. */
export const accessKeyOf = (label: string, platform: Platform) =>
  platform === "darwin" ? undefined : readLabel(label).key;

/**
 * The label as this platform shows it, its access key's mark taken out off
 * macOS and a literal `&&` kept.
 */
export const withoutAccessKey = (label: string, platform: Platform) => {
  const { keyIndex } = readLabel(label);

  return platform === "darwin" || keyIndex === undefined
    ? label
    : label.slice(0, keyIndex) + label.slice(keyIndex + 1);
};

const takesKey = (item: AccessKeyItem): item is { label: string } =>
  item.type !== "separator" &&
  item.visible !== false &&
  typeof item.label === "string" &&
  item.label !== "";

const keyLevel = <T extends AccessKeyItem>(items: readonly T[]): T[] => {
  const read = items.map((item) =>
    takesKey(item) ? readLabel(item.label) : undefined
  );
  const taken = new Set(read.flatMap((label) => label?.key ?? []));

  return items.map((item, position) => {
    const label = read[position];
    const submenu = Array.isArray(item.submenu)
      ? { submenu: keyLevel(item.submenu as AccessKeyItem[]) }
      : {};

    if (!takesKey(item) || label === undefined || label.key !== undefined) {
      return { ...item, ...submenu };
    }

    const free = [
      ...label.letters.filter((letter) => letter.wordStart),
      ...label.letters.filter((letter) => !letter.wordStart),
    ].find((letter) => !taken.has(letter.key));

    if (free === undefined) {
      return { ...item, ...submenu };
    }

    taken.add(free.key);

    return {
      ...item,
      ...submenu,
      label: `${item.label.slice(0, free.index)}&${item.label.slice(free.index)}`,
    };
  });
};

/**
 * The menu with an access key on each shown item that a letter or digit of
 * its label can give one unique within its level, each submenu a level of its own;
 * a key a label already carries is kept. macOS shows none, so it is left as
 * it is there.
 */
export const withAccessKeys = <T extends AccessKeyItem>(
  items: readonly T[],
  platform: Platform
): T[] => (platform === "darwin" ? [...items] : keyLevel(items));
