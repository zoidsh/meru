import { describe, expect, it } from "vitest";

import {
  PROFILE_COLOR_NAMES,
  firstUnusedColor,
  isProfileColorName,
  paletteColor,
  profileColor,
  profileColorName,
  withColorsStored,
} from "./profile-color.ts";
import { newProfile } from "./state.ts";
import type { Profile } from "./state.ts";

const profiles = Array.from({ length: 10 }, (_, index) =>
  newProfile(`p${index}`, `Profile ${index + 1}`)
);

const colored = (id: string, color: unknown): Profile => ({
  ...newProfile(id, id),
  color,
});

/** v3's account colours, which the importer stores unchanged. */
const V3_COLORS = [
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
];

const BY_PLACE = [
  "blue",
  "orange",
  "green",
  "pink",
  "cyan",
  "lime",
  "amber",
  "violet",
];

describe(isProfileColorName, () => {
  it("takes every one of v3's account colours as it is", () => {
    expect(V3_COLORS.filter((name) => !isProfileColorName(name))).toStrictEqual(
      []
    );
  });

  it("lists them in the picker in v3's order, round the hue circle", () => {
    expect(PROFILE_COLOR_NAMES).toStrictEqual(V3_COLORS);
  });
});

describe(profileColor, () => {
  it("gives each profile with none stored the design's eight by its place, round again after the eighth", () => {
    expect(
      profiles.map((profile) => profileColorName({ profiles }, profile.id))
    ).toStrictEqual([...BY_PLACE, "blue", "orange"]);
    expect(profileColor({ profiles }, "p1")).toBe(paletteColor("orange"));
  });

  it("gives a profile that is not listed the first colour", () => {
    expect(profileColor({ profiles }, "gone")).toBe(paletteColor("blue"));
  });

  it("reads a stored colour by name, and one it does not know as the colour at the profile's place", () => {
    const state = {
      profiles: [
        colored("a", "violet"),
        colored("b", "red"),
        colored("c", 3),
        colored("d", "toString"),
        colored("e", "fuchsia"),
      ],
    };

    expect(
      state.profiles.map((profile) => profileColorName(state, profile.id))
    ).toStrictEqual(["violet", "orange", "green", "pink", "fuchsia"]);
  });
});

describe(firstUnusedColor, () => {
  it("takes the first colour no profile has, stored or by place", () => {
    expect(
      firstUnusedColor({
        profiles: [newProfile("a", "a"), colored("b", "green")],
      })
    ).toBe("orange");
  });

  it("after the design's eight, takes the seven v3 added in the picker's order", () => {
    expect(firstUnusedColor({ profiles: profiles.slice(0, 8) })).toBe("yellow");
    expect(
      firstUnusedColor({
        profiles: [...profiles.slice(0, 8), colored("y", "yellow")],
      })
    ).toBe("emerald");
  });

  it("goes by the new profile's place once all fifteen are taken", () => {
    const all = PROFILE_COLOR_NAMES.map((name) => colored(name, name));

    expect(firstUnusedColor({ profiles: all })).toBe(BY_PLACE[15 % 8]);
  });
});

describe(withColorsStored, () => {
  it("stores each colour that came from a place and keeps the ones stored", () => {
    expect(
      withColorsStored({
        profiles: [newProfile("a", "a"), colored("b", "lime")],
      }).map((profile) => profile.color)
    ).toStrictEqual(["blue", "lime"]);
  });

  it("leaves the profiles before `from` as they are", () => {
    expect(
      withColorsStored(
        { profiles: [newProfile("a", "a"), newProfile("b", "b")] },
        1
      ).map((profile) => profile.color)
    ).toStrictEqual([undefined, "orange"]);
  });

  it("leaves a stored colour it cannot read as found", () => {
    expect(
      withColorsStored({
        profiles: [
          { ...newProfile("a", "a"), color: "red" },
          { ...newProfile("b", "b"), color: 7 },
        ],
      }).map((profile) => profile.color)
    ).toStrictEqual(["red", 7]);
  });
});
