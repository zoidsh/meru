import { describe, expect, it } from "vitest";

import { trayTemplate } from "./tray.ts";

const click = () => {};

const menu = [
  { kind: "item" as const, label: "Work && Play", click },
  {
    kind: "checkbox" as const,
    label: "Do Not Disturb",
    checked: false,
    enabled: true,
    click,
  },
  { kind: "separator" as const },
  { kind: "item" as const, label: "Show Meru", click },
  { kind: "item" as const, label: "Quit Meru", click },
];

describe(trayTemplate, () => {
  it("gives each item an access key of its own off macOS, a profile's ampersand kept literal", () => {
    expect(trayTemplate(menu, "linux").map(({ label }) => label)).toStrictEqual(
      [
        "&Work && Play",
        "&Do Not Disturb",
        undefined,
        "&Show Meru",
        "&Quit Meru",
      ]
    );
  });

  it("leaves the labels as they are on macOS", () => {
    expect(
      trayTemplate(menu, "darwin").map(({ label }) => label)
    ).toStrictEqual(
      menu.map((item) => ("label" in item ? item.label : undefined))
    );
  });
});
