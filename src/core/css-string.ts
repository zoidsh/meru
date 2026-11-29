/**
 * `text` as a quoted CSS string. Everything but letters, marks, digits, a
 * space and `_ . - /` is written as a hex escape, so no quote, backslash,
 * newline, bracket or markup in a name can end the string or the selector.
 */
export const cssString = (text: string) =>
  `"${text.replaceAll(/[^\p{L}\p{M}\p{N} _./-]/gu, (character) => `\\${(character.codePointAt(0) ?? 0).toString(16)} `)}"`;
