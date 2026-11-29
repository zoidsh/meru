import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";

import { HOOK_GUARD } from "./gmail-hooks.ts";
import {
  DEFAULT_LABEL_COLOR,
  LABEL_COLORS_MAX,
  LABEL_NAME_MAX_LENGTH,
  addLabelColor,
  cssString,
  labelColors,
  labelColorsStylesheet,
  labelTextColor,
  removeLabelColor,
  updateLabelColor,
} from "./label-colors.ts";
import { decodeState, encodeState } from "./state.ts";
import type { State } from "./state.ts";

const PROFILE = "p1";
const OTHER = "p2";

const stateWith = (labelColorsValue?: unknown): State => {
  const decoded = decodeState({
    version: 1,
    profiles: [
      {
        id: PROFILE,
        name: "Default",
        ...(labelColorsValue !== undefined && {
          labelColors: labelColorsValue,
        }),
      },
      { id: OTHER, name: "Work" },
    ],
    selectedProfileId: PROFILE,
  });

  if (decoded.kind !== "read") {
    throw new Error("The state did not decode");
  }

  return decoded.value;
};

const written = (state: State | undefined) =>
  state &&
  (encodeState(state) as { profiles: Record<string, unknown>[] }).profiles[0]
    ?.labelColors;

const entry = (
  label: string,
  color = "#d93025",
  textColor: "auto" | "white" | "black" = "auto",
  id = label
) => ({ id, label, color, textColor });

/** Reads a CSS string back as the engine would: each hex escape is one code point. */
const unquote = (quoted: string) =>
  quoted
    .slice(1, -1)
    .replaceAll(/\\(?<hex>[\da-f]{1,6}) /gu, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16))
    );

/** The selectors of a stylesheet, one per rule, with the guard taken off. */
const selectors = (css: string) =>
  css
    .split("\n")
    .map((rule) => rule.slice(0, rule.indexOf(" { ")).replace(HOOK_GUARD, ""));

/** A label's chips and navigation row in Gmail's markup, named `name`. */
const labelMarkup = (name: string) => {
  const attribute = name.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

  return `<table gh="tl"><tr><td><div class="at" title="${attribute}"><div class="au"><div class="av">${name}</div></div></div></td></tr></table>
    <div class="ahR"><div class="hN" data-name="${attribute}"></div><div class="hO" data-name="${attribute}"></div></div>
    <div class="aim"><div class="aEe"></div><div data-label-name="${attribute}"></div></div>`;
};

describe(cssString, () => {
  const hostile = [
    'Say "hi"',
    String.raw`back\slash`,
    "line\nbreak",
    "carriage\rreturn",
    "tab\there",
    "bracket]",
    "</style><script>alert(1)</script>",
    "a) b { color: red } .x(",
    "'single'",
    "Projekt/Übersicht",
    "工作",
    "שלום",
    "\u2028separator",
    "emoji 📬",
    "\\22 already escaped",
  ];

  it.each(hostile)(
    "keeps %j to one string that reads back as itself",
    (name) => {
      const quoted = cssString(name);

      // Nothing in it can end the string or start anything else.
      expect(quoted).toMatch(
        /^"(?:[\p{L}\p{M}\p{N} _./-]|\\[\da-f]{1,6} )*"$/u
      );
      expect(unquote(quoted)).toBe(name);
    }
  );
});

describe(labelTextColor, () => {
  it("takes white or black as chosen", () => {
    expect(labelTextColor("#ffffff", "white")).toBe("#ffffff");
    expect(labelTextColor("#000000", "black")).toBe("#000000");
  });

  it("resolves automatic to white on black and black on white", () => {
    expect(labelTextColor("#000000", "auto")).toBe("#ffffff");
    expect(labelTextColor("#ffffff", "auto")).toBe("#000000");
  });

  it("resolves automatic to white on Gmail's own blue and black on its yellow, as Gmail draws them", () => {
    expect(labelTextColor("#1a73e8", "auto")).toBe("#ffffff");
    expect(labelTextColor("#0b57d0", "auto")).toBe("#ffffff");
    expect(labelTextColor("#fbbc04", "auto")).toBe("#000000");
  });

  it("resolves automatic either side of the middle brightness, 128", () => {
    expect(labelTextColor("#7f7f7f", "auto")).toBe("#ffffff");
    expect(labelTextColor("#808080", "auto")).toBe("#000000");
  });
});

describe(labelColorsStylesheet, () => {
  it("is empty for no list, an empty one, or one of no named label", () => {
    expect(labelColorsStylesheet(undefined)).toBe("");
    expect(labelColorsStylesheet([])).toBe("");
    expect(labelColorsStylesheet([entry(""), entry("   ", "#000000")])).toBe(
      ""
    );
  });

  it("colors a label's list chip and its text, its thread chip and remove button, and its navigation icon, each through the guard", () => {
    const css = labelColorsStylesheet([entry("Work", "#D93025", "auto")]);

    expect(css.split("\n")).toStrictEqual([
      `.at[title="Work"]${HOOK_GUARD} { background-color: #d93025 !important; border-color: #d93025 !important; }`,
      `.at[title="Work"] *${HOOK_GUARD} { color: #ffffff !important; border-color: #d93025 !important; }`,
      `.ahR .hN[data-name="Work"]${HOOK_GUARD} { background-color: #d93025 !important; color: #ffffff !important; border-color: #d93025 !important; }`,
      `.ahR .hO[data-name="Work"]${HOOK_GUARD} { background-color: #d93025 !important; color: #ffffff !important; border-color: #d93025 !important; }`,
      `.aim:has([data-label-name="Work"]) .aEe${HOOK_GUARD} { background-color: #d93025 !important; border-color: #d93025 !important; }`,
    ]);
  });

  it("matches a nested label by its whole path, trimmed", () => {
    expect(
      selectors(labelColorsStylesheet([entry("  Clients/Acme ")]))
    ).toContain('.ahR .hN[data-name="Clients/Acme"]');
  });

  it("keeps every hostile name inside its own selector's string", () => {
    const names = ['a"]{} body{display:none} [x="', "x\n}", "</style>"];
    const css = labelColorsStylesheet(
      names.map((name, index) => entry(name, "#000000", "auto", `${index}`))
    );

    expect(css.split("\n")).toHaveLength(names.length * 5);

    for (const selector of selectors(css)) {
      const [quoted] = selector.match(/"[^"]*"/u) ?? [""];

      expect(names).toContain(unquote(quoted));
      expect(selector.replace(quoted, '"N"')).toMatch(
        /^(?:\.at\[title="N"\]|\.at\[title="N"\] \*|\.ahR \.h[NO]\[data-name="N"\]|\.aim:has\(\[data-label-name="N"\]\) \.aEe)$/u
      );
    }
  });

  it("selects the chips and the row of the label named, whatever its name holds, and none of another's, its parent's or its child's, or in mail", () => {
    // Gmail draws a nested label's row as its parent's sibling, not inside it.
    const names = [
      'Say "hi"',
      String.raw`a\b`,
      "x]y",
      "Clients",
      "Clients/Acme",
    ];
    const { document } = parseHTML(
      `<html><body>${names.map(labelMarkup).join("")}<div data-message-id="m">${labelMarkup(names[0] ?? "")}</div></body></html>`
    );

    for (const [index, name] of names.entries()) {
      const css = labelColorsStylesheet([
        entry(name, "#000000", "auto", `${index}`),
      ]);
      const matched = css
        .split("\n")
        .flatMap((rule) => [
          ...document.querySelectorAll(rule.slice(0, rule.indexOf(" { "))),
        ]);

      // The chip, its two descendants, both thread chips and the icon.
      expect(matched).toHaveLength(6);
      expect(
        matched.every((element) => !element.closest("[data-message-id]"))
      ).toBeTruthy();
      expect(
        matched.every((element) => {
          const holder = element.closest(".at, .ahR > *, .aim");
          const named = holder?.matches(".aim")
            ? holder.querySelector("[data-label-name]")
            : holder;

          return ["title", "data-name", "data-label-name"].some(
            (attribute) => named?.getAttribute(attribute) === name
          );
        })
      ).toBeTruthy();
    }
  });

  it("writes only a color of the form #rrggbb, leaving out an entry with any other", () => {
    const css = labelColorsStylesheet([
      entry("A", "red"),
      entry("B", "#fff"),
      entry("C", "#12345g"),
      entry("D", "#000000; } body { display: none } .x {"),
      entry("E", "rgb(0, 0, 0)"),
      entry("Kept", "#0B8043"),
    ]);

    expect(
      new Set(
        selectors(css).map(
          (selector) => /"(?<name>.*)"/u.exec(selector)?.groups?.name
        )
      )
    ).toStrictEqual(new Set(["Kept"]));
    expect(css).toContain("#0b8043");
  });

  it("drops an entry that does not decode and applies the rest", () => {
    const css = labelColorsStylesheet([
      "not an entry",
      { id: "x", label: "No color", textColor: "auto" },
      { id: "y", label: "Bad text", color: "#000000", textColor: "grey" },
      { label: "No id", color: "#000000", textColor: "auto" },
      entry("Fine"),
    ]);

    expect(
      new Set(
        selectors(css).map(
          (selector) => /"(?<name>.*)"/u.exec(selector)?.groups?.name
        )
      )
    ).toStrictEqual(new Set(["Fine"]));
  });

  it("lets the later of two entries for the same label win", () => {
    const css = labelColorsStylesheet([
      entry("Work", "#111111", "auto", "1"),
      entry("Home", "#222222", "auto", "2"),
      entry(" Work", "#333333", "black", "3"),
    ]);

    expect(css).not.toContain("#111111");
    expect(css.split("\n")).toHaveLength(10);
    const work = css.split("\n").filter((rule) => rule.includes('"Work"'));

    expect(work).toHaveLength(5);
    expect(
      work.every(
        (rule) => rule.includes("#333333") && !rule.includes("color: #ffffff")
      )
    ).toBeTruthy();
  });
});

describe(labelColors, () => {
  it("reads the entries that decode, in order, the first of a repeated id, and none from anything but a list", () => {
    const state = stateWith([
      entry("A", "#000000", "auto", "1"),
      { id: "2", label: "Two", color: "blue", textColor: "auto" },
      entry("C", "#ffffff", "white", "1"),
      entry("D", "#ffffff", "black", "4"),
    ]);

    expect(labelColors(state, PROFILE).map(({ label }) => label)).toStrictEqual(
      ["A", "D"]
    );
    expect(labelColors(stateWith({ not: "a list" }), PROFILE)).toStrictEqual(
      []
    );
    expect(labelColors(state, OTHER)).toStrictEqual([]);
  });

  it("writes every entry back as found, unknown keys included", () => {
    const entries = [
      { ...entry("A"), later: { kept: true } },
      "not an entry",
      { id: "2", label: 7 },
    ];

    expect(written(stateWith(entries))).toStrictEqual(entries);
  });
});

let ids = 0;
const newId = () => {
  ids += 1;

  return `n${ids}`;
};

describe(addLabelColor, () => {
  it("adds an unnamed entry last, in the default color and automatic text", () => {
    const added = addLabelColor(stateWith(["kept"]), PROFILE, newId);

    expect(added && written(added.state)).toStrictEqual([
      "kept",
      {
        id: added?.id,
        label: "",
        color: DEFAULT_LABEL_COLOR,
        textColor: "auto",
      },
    ]);
  });

  it("adds nothing to an unknown profile, a full list, or a stored value that is no list", () => {
    const full = Array.from({ length: LABEL_COLORS_MAX }, (_, index) =>
      entry(`L${index}`, "#000000", "auto", `${index}`)
    );

    expect(addLabelColor(stateWith(), "gone", newId)).toBeUndefined();
    expect(addLabelColor(stateWith(full), PROFILE, newId)).toBeUndefined();
    expect(addLabelColor(stateWith("text"), PROFILE, newId)).toBeUndefined();
  });
});

describe(updateLabelColor, () => {
  const state = stateWith([
    "first",
    { ...entry("Work", "#000000", "auto", "w"), later: 1 },
  ]);

  it("changes the name, trimmed and without control characters, the color in lower case, and the text color, keeping the rest", () => {
    const next = updateLabelColor(state, PROFILE, "w", {
      label: "  Clients/\u0007Acme ",
      color: "#ABCDEF",
      textColor: "white",
    });

    expect(written(next)).toStrictEqual([
      "first",
      {
        id: "w",
        label: "Clients/Acme",
        color: "#abcdef",
        textColor: "white",
        later: 1,
      },
    ]);
  });

  it("changes nothing for an unknown entry, a color not #rrggbb, an unknown text color, a name too long, or no change", () => {
    expect(
      updateLabelColor(state, PROFILE, "gone", { label: "X" })
    ).toBeUndefined();
    expect(
      updateLabelColor(state, PROFILE, "w", { color: "red" })
    ).toBeUndefined();
    expect(
      updateLabelColor(state, PROFILE, "w", {
        textColor: "grey" as "auto",
      })
    ).toBeUndefined();
    expect(
      updateLabelColor(state, PROFILE, "w", {
        label: "x".repeat(LABEL_NAME_MAX_LENGTH + 1),
      })
    ).toBeUndefined();
    expect(
      updateLabelColor(state, PROFILE, "w", {
        label: " Work ",
        color: "#000000",
      })
    ).toBeUndefined();
  });
});

describe(removeLabelColor, () => {
  it("removes the entry shown, keeping what does not decode where it was", () => {
    const state = stateWith(["first", entry("A"), entry("B")]);

    expect(written(removeLabelColor(state, PROFILE, "A"))).toStrictEqual([
      "first",
      entry("B"),
    ]);
    expect(removeLabelColor(state, PROFILE, "gone")).toBeUndefined();
  });
});
