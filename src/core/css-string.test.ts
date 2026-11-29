import { describe, expect, it } from "vitest";

import { cssString } from "./css-string.ts";

/** Reads a CSS string back as the engine would: each hex escape is one code point. */
const unquote = (quoted: string) =>
  quoted
    .slice(1, -1)
    .replaceAll(/\\(?<hex>[\da-f]{1,6}) /gu, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16))
    );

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
