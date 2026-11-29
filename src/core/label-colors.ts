import { z } from "zod/mini";

import { HOOK_GUARD, labelAnchors } from "./gmail-hooks.ts";
import type { LabelPaint } from "./gmail-hooks.ts";
import type { State } from "./state.ts";

export const LABEL_TEXT_COLORS = ["auto", "white", "black"] as const;

export type LabelTextColor = (typeof LABEL_TEXT_COLORS)[number];

/** The most label colors a profile keeps. */
export const LABEL_COLORS_MAX = 100;

/** Gmail's own limit on a label's name, its whole path for a nested one. */
export const LABEL_NAME_MAX_LENGTH = 225;

/** A new label color's, Gmail's own blue, as v3's was. */
export const DEFAULT_LABEL_COLOR = "#1a73e8";

const HEX_COLOR = /^#[\da-f]{6}$/iu;

export const isHexColor = (value: string) => HEX_COLOR.test(value);

// Loose, so a key a later build adds survives this one writing the list.
const labelColorSchema = z.looseObject({
  id: z.string().check(z.minLength(1)),
  /** Empty until the person names it, and then applied to nothing. */
  label: z.string().check(
    z.maxLength(LABEL_NAME_MAX_LENGTH),
    z.refine((value) => value.isWellFormed())
  ),
  color: z.string().check(z.refine(isHexColor)),
  textColor: z.enum(LABEL_TEXT_COLORS),
});

export type LabelColor = z.infer<typeof labelColorSchema>;

const readable = (entry: unknown) => {
  const parsed = labelColorSchema.safeParse(entry);

  return parsed.success ? parsed.data : undefined;
};

/**
 * The entries of a stored list that can be read, in their order: one that
 * does not parse, or repeats an earlier one's id, is left out; anything but
 * a list reads as none.
 */
export const readLabelColors = (entries: unknown): LabelColor[] => {
  if (!Array.isArray(entries)) {
    return [];
  }

  const ids = new Set<string>();

  return entries.flatMap((entry: unknown) => {
    const color = readable(entry);

    if (!color || ids.has(color.id)) {
      return [];
    }

    ids.add(color.id);

    return [color];
  });
};

const stored = (state: State, profileId: string) =>
  state.profiles.find((profile) => profile.id === profileId)?.labelColors;

/**
 * The profile's label colors that can be read; what does not is kept in
 * the file where it was, and neither shown nor applied.
 */
export const labelColors = (state: State, profileId: string): LabelColor[] =>
  readLabelColors(stored(state, profileId));

/** A channel of sRGB, `0` to `255`, as linear light. */
const linear = (channel: number) => {
  const value = channel / 255;

  // sRGB's linear segment ends at 0.04045, between channels 10 and 11.
  return channel <= 10 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

/** WCAG's relative luminance of a `#rrggbb` color. */
const luminance = (color: string) => {
  const [red, green, blue] = [1, 3, 5].map((at) =>
    linear(Number.parseInt(color.slice(at, at + 2), 16))
  ) as [number, number, number];

  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

/**
 * The text color on `color`: as chosen, or, for `auto`, whichever of white
 * and black contrasts with it more, black on a tie.
 */
export const labelTextColor = (color: string, textColor: LabelTextColor) => {
  if (textColor !== "auto") {
    return textColor === "white" ? "#ffffff" : "#000000";
  }

  const background = luminance(color) + 0.05;

  return background / 0.05 >= 1.05 / background ? "#000000" : "#ffffff";
};

/**
 * `text` as a quoted CSS string. Everything but letters, marks, digits, a
 * space and `_ . - /` is written as a hex escape, so no quote, backslash,
 * newline, bracket or markup in a name can end the string or the selector.
 */
export const cssString = (text: string) =>
  `"${text.replaceAll(/[^\p{L}\p{M}\p{N} _./-]/gu, (character) => `\\${(character.codePointAt(0) ?? 0).toString(16)} `)}"`;

const declarations = (paint: LabelPaint, fill: string, text: string) => {
  const parts = {
    fill: [`background-color: ${fill}`, `border-color: ${fill}`],
    text: [`color: ${text}`, `border-color: ${fill}`],
    both: [
      `background-color: ${fill}`,
      `color: ${text}`,
      `border-color: ${fill}`,
    ],
  }[paint];

  return parts.map((part) => `${part} !important;`).join(" ");
};

/**
 * The stylesheet that colors each label of `entries`, a stored list read as
 * `readLabelColors` reads it: an entry with an empty name colors nothing,
 * and of two with the same name, the later wins. One rule per part, since a
 * selector the engine cannot parse drops the whole rule it is in. Empty for
 * no label to color.
 */
export const labelColorsStylesheet = (entries: unknown): string => {
  const byName = new Map<string, LabelColor>();

  for (const entry of readLabelColors(entries)) {
    const name = entry.label.trim();

    if (name !== "") {
      byName.delete(name);
      byName.set(name, entry);
    }
  }

  return [...byName]
    .flatMap(([name, { color, textColor }]) => {
      const fill = color.toLowerCase();
      const text = labelTextColor(fill, textColor);

      return labelAnchors(cssString(name)).map(
        ({ anchor, paint }) =>
          `${anchor}${HOOK_GUARD} { ${declarations(paint, fill, text)} }`
      );
    })
    .join("\n");
};

/** The stylesheet of the profile's label colors as `state` holds them. */
export const profileLabelColorsStylesheet = (state: State, profileId: string) =>
  labelColorsStylesheet(stored(state, profileId));

/** What a change may set of a label color; the name as typed. */
export interface LabelColorChange {
  label?: string | undefined;
  color?: string | undefined;
  textColor?: LabelTextColor | undefined;
}

/**
 * A name as typed, without control characters and trimmed; nothing when it
 * is too long or not well formed.
 */
const cleanName = (name: string) => {
  const cleaned = name.replaceAll(/\p{Cc}/gu, "").trim();

  return cleaned.length <= LABEL_NAME_MAX_LENGTH && cleaned.isWellFormed()
    ? cleaned
    : undefined;
};

const withEntries = (
  state: State,
  profileId: string,
  change: (entries: unknown[]) => unknown[]
): State => ({
  ...state,
  profiles: state.profiles.map((profile) => {
    if (profile.id !== profileId) {
      return profile;
    }

    const entries = profile.labelColors;

    return {
      ...profile,
      labelColors: change(Array.isArray(entries) ? entries : []),
    };
  }),
});

/**
 * The profile's list with a new entry last, unnamed, in the default color
 * and automatic text, and its id; nothing when the profile is unknown, its
 * list is full, or what is stored is no list this build can add to.
 */
export const addLabelColor = (
  state: State,
  profileId: string,
  newId: () => string
): { state: State; id: string } | undefined => {
  const entries = stored(state, profileId);

  if (
    !state.profiles.some((profile) => profile.id === profileId) ||
    !(entries === undefined || Array.isArray(entries)) ||
    labelColors(state, profileId).length >= LABEL_COLORS_MAX
  ) {
    return undefined;
  }

  const id = newId();

  return {
    id,
    state: withEntries(state, profileId, (list) => [
      ...list,
      { id, label: "", color: DEFAULT_LABEL_COLOR, textColor: "auto" },
    ]),
  };
};

const indexOf = (entries: unknown[], id: string) =>
  entries.findIndex((entry) => readable(entry)?.id === id);

/**
 * The profile's entry whose id is `id` with `change` made, keeping any key
 * it does not know; nothing when there is no such entry, the change cannot
 * be written or changes nothing.
 */
export const updateLabelColor = (
  state: State,
  profileId: string,
  id: string,
  change: LabelColorChange
): State | undefined => {
  const current = labelColors(state, profileId).find(
    (entry) => entry.id === id
  );
  const label =
    change.label === undefined ? undefined : cleanName(change.label);

  if (
    !current ||
    (change.label !== undefined && label === undefined) ||
    (change.color !== undefined && !isHexColor(change.color)) ||
    (change.textColor !== undefined &&
      !LABEL_TEXT_COLORS.includes(change.textColor))
  ) {
    return undefined;
  }

  const next = {
    label: label ?? current.label,
    color: change.color?.toLowerCase() ?? current.color,
    textColor: change.textColor ?? current.textColor,
  };

  if (
    next.label === current.label &&
    next.color === current.color &&
    next.textColor === current.textColor
  ) {
    return undefined;
  }

  return withEntries(state, profileId, (entries) => {
    const index = indexOf(entries, id);

    return entries.map((entry, at) =>
      at === index ? { ...(entry as LabelColor), ...next } : entry
    );
  });
};

/**
 * Without the profile's entry whose id is `id`; entries that do not parse
 * stay where they were. Nothing when there is none to remove.
 */
export const removeLabelColor = (
  state: State,
  profileId: string,
  id: string
): State | undefined =>
  labelColors(state, profileId).some((entry) => entry.id === id)
    ? withEntries(state, profileId, (entries) => {
        const index = indexOf(entries, id);

        return entries.filter((_, at) => at !== index);
      })
    : undefined;
