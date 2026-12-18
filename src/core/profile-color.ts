import type { Profile, State } from "./state.ts";

/**
 * The profile colours by name, in the picker's order round the hue circle,
 * one value for light and dark alike. The names are v3's fifteen account
 * colours, so an imported one is stored as it is; the eight the design drew
 * keep their values, and the seven v3 added sit between them, which puts
 * indigo within about ten degrees of blue and of violet.
 */
const PALETTE = {
  orange: "#ff6227",
  amber: "oklch(0.74 0.15 80)",
  yellow: "oklch(0.82 0.16 100)",
  lime: "oklch(0.7 0.17 125)",
  green: "oklch(0.72 0.19 150)",
  emerald: "oklch(0.7 0.15 165)",
  teal: "oklch(0.7 0.12 183)",
  cyan: "oklch(0.7 0.13 200)",
  sky: "oklch(0.68 0.15 237)",
  blue: "#2d52d2",
  indigo: "oklch(0.54 0.2 276)",
  violet: "oklch(0.58 0.2 285)",
  purple: "oklch(0.6 0.23 304)",
  fuchsia: "oklch(0.65 0.25 316)",
  pink: "oklch(0.65 0.2 330)",
} as const;

export type ProfileColorName = keyof typeof PALETTE;

export const PROFILE_COLOR_NAMES = Object.keys(PALETTE) as [
  ProfileColorName,
  ...ProfileColorName[],
];

export const PROFILE_COLORS = PROFILE_COLOR_NAMES.map((name) => PALETTE[name]);

/**
 * The design's eight in its order, which a profile with no colour stored
 * takes by its place: only these eight, since a `state.json` may hold such
 * profiles whose colour must not change with the palette's size.
 */
const BY_PLACE = [
  "blue",
  "orange",
  "green",
  "pink",
  "cyan",
  "lime",
  "amber",
  "violet",
] as const satisfies readonly ProfileColorName[];

/** The order a new profile is given a colour in: the eight, then the rest. */
const HANDED_OUT: readonly ProfileColorName[] = [
  ...BY_PLACE,
  ...PROFILE_COLOR_NAMES.filter(
    (name) => !(BY_PLACE as readonly string[]).includes(name)
  ),
];

export const isProfileColorName = (value: unknown): value is ProfileColorName =>
  typeof value === "string" && Object.hasOwn(PALETTE, value);

/** The colour at a place in the row, round the eight again after the eighth. */
const colorAt = (index: number): ProfileColorName =>
  BY_PLACE[index % BY_PLACE.length] ?? BY_PLACE[0];

/**
 * A profile's colour by name: the one stored, else the one at its place in
 * the row, as before colours were stored; the first for one not listed.
 */
export const profileColorName = (
  state: Pick<State, "profiles">,
  profileId: string
): ProfileColorName => {
  const index = state.profiles.findIndex((profile) => profile.id === profileId);
  const stored = state.profiles[index]?.color;

  return isProfileColorName(stored) ? stored : colorAt(Math.max(0, index));
};

/** A colour of the palette, as CSS. */
export const paletteColor = (name: ProfileColorName) => PALETTE[name];

/** A profile's colour, as CSS. */
export const profileColor = (
  state: Pick<State, "profiles">,
  profileId: string
) => paletteColor(profileColorName(state, profileId));

/**
 * The colour a profile added now takes: the first no listed profile has,
 * else the one at the new profile's place.
 */
export const firstUnusedColor = (
  state: Pick<State, "profiles">
): ProfileColorName => {
  const used = new Set(
    state.profiles.map((profile) => profileColorName(state, profile.id))
  );

  return (
    HANDED_OUT.find((name) => !used.has(name)) ?? colorAt(state.profiles.length)
  );
};

/**
 * The profiles with the colour of each from place `from` on stored, so a
 * change of their places changes no colour that came from a place. A stored
 * value this build cannot read is left as found, since `state.json` keeps
 * what it does not understand; that profile follows its new place here.
 */
export const withColorsStored = (
  state: Pick<State, "profiles">,
  from = 0
): Profile[] =>
  state.profiles.map((profile, index) =>
    index < from || profile.color !== undefined
      ? profile
      : { ...profile, color: profileColorName(state, profile.id) }
  );
