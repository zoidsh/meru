import { describe, expect, it } from "vitest";

import {
  accessKeyOf,
  withAccessKeys,
  withoutAccessKey,
} from "./access-keys.ts";

const labels = (items: readonly { label?: string }[]) =>
  items.map((item) => item.label);

describe(withAccessKeys, () => {
  it("gives each item a key of its own, the first letter where it is free, then a word's start, then any letter", () => {
    expect(
      labels(
        withAccessKeys(
          [
            { label: "Copy" },
            { label: "Cut" },
            { label: "Copy Link" },
            { label: "Close" },
          ],
          "win32"
        )
      )
    ).toStrictEqual(["&Copy", "C&ut", "Copy &Link", "Cl&ose"]);
  });

  it("matches letters whatever their case", () => {
    expect(
      labels(withAccessKeys([{ label: "Paste" }, { label: "paste" }], "linux"))
    ).toStrictEqual(["&Paste", "p&aste"]);
  });

  it("leaves an item whose letters are all taken without a key", () => {
    expect(
      labels(
        withAccessKeys(
          [{ label: "Ab" }, { label: "Ba" }, { label: "Ab" }],
          "win32"
        )
      )
    ).toStrictEqual(["&Ab", "&Ba", "Ab"]);
  });

  it("keys each submenu on its own, so a letter its parent's level took is free in it", () => {
    const [view] = withAccessKeys(
      [
        {
          label: "View",
          submenu: [
            { label: "Value" },
            { label: "Zoom In" },
            { label: "Zoom Out" },
          ],
        },
        { label: "Window" },
      ],
      "win32"
    );

    expect(view?.label).toBe("&View");
    expect(labels(view?.submenu as { label: string }[])).toStrictEqual([
      "&Value",
      "&Zoom In",
      "Zoom &Out",
    ]);
  });

  it("gives a separator and a hidden item none, and lets them take no letter from the rest", () => {
    expect(
      withAccessKeys(
        [
          { label: "Reload", visible: false },
          { type: "separator" },
          { label: "Redo" },
        ],
        "win32"
      )
    ).toStrictEqual([
      { label: "Reload", visible: false },
      { type: "separator" },
      { label: "&Redo" },
    ]);
  });

  it("falls back on a digit once a label's letters are taken", () => {
    expect(
      labels(
        withAccessKeys(
          [{ label: "For 1 Hour" }, { label: "For 4 Hours" }, { label: "Fur" }],
          "win32"
        )
      )
    ).toStrictEqual(["&For 1 Hour", "For &4 Hours", "F&ur"]);
  });

  it("keeps a literal ampersand literal and keys another letter", () => {
    expect(
      labels(withAccessKeys([{ label: "&&Co" }, { label: "R&&D" }], "win32"))
    ).toStrictEqual(["&&&Co", "&R&&D"]);
  });

  it("keeps a key a label already has, and no other item takes it", () => {
    expect(
      labels(withAccessKeys([{ label: "Mail" }, { label: "&Move" }], "linux"))
    ).toStrictEqual(["M&ail", "&Move"]);
  });

  it("keys a cased script's letters and leaves a caseless script's label as it is", () => {
    expect(
      labels(
        withAccessKeys(
          [{ label: "Вставить" }, { label: "コピー" }, { label: "Édition" }],
          "win32"
        )
      )
    ).toStrictEqual(["&Вставить", "コピー", "&Édition"]);
  });

  it("gives the same keys for the same menu", () => {
    const menu = [{ label: "Copy" }, { label: "Cut" }, { label: "Close" }];

    expect(withAccessKeys(menu, "win32")).toStrictEqual(
      withAccessKeys(menu, "win32")
    );
  });

  it("changes nothing on macOS, which shows no access keys", () => {
    const menu = [
      { label: "Copy" },
      { label: "R&&D", submenu: [{ label: "A" }] },
    ];

    expect(withAccessKeys(menu, "darwin")).toStrictEqual(menu);
  });
});

describe(accessKeyOf, () => {
  it("reads the letter after a lone ampersand, never a literal one, and none on macOS", () => {
    expect([
      accessKeyOf("C&ut", "win32"),
      accessKeyOf("R&&D", "linux"),
      accessKeyOf("&&&Co", "linux"),
      accessKeyOf("Cut", "win32"),
      accessKeyOf("R&D", "darwin"),
    ]).toStrictEqual(["u", undefined, "c", undefined, undefined]);
  });
});

describe(withoutAccessKey, () => {
  it("takes the key's mark out and keeps a literal ampersand, and on macOS, which shows an ampersand as it is, keeps the label whole", () => {
    expect([
      withoutAccessKey("C&ut", "win32"),
      withoutAccessKey("&&&Co", "linux"),
      withoutAccessKey("R&&D", "linux"),
      withoutAccessKey("R&D", "darwin"),
    ]).toStrictEqual(["Cut", "&&Co", "R&&D", "R&D"]);
  });
});
