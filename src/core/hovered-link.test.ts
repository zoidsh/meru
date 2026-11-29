import { describe, expect, it } from "vitest";

import {
  HOVERED_LINK_MAX_LENGTH,
  hoveredLinkScript,
  hoveredLinkText,
} from "./hovered-link.ts";

const GMAIL = "https://mail.google.com/mail/u/0/#inbox";

describe("what a hovered link shows", () => {
  it.each([
    ["no link", ""],
    ["Gmail's own view", "https://mail.google.com/mail/u/0/#sent"],
    ["the page itself", "https://mail.google.com/mail/u/0/"],
    // oxlint-disable-next-line no-script-url -- a link's target, never run
    ["a script", "javascript:void(0)"],
    // oxlint-disable-next-line no-script-url -- a link's target, never run
    ["a script in capitals", "JavaScript:alert(1)"],
  ])("shows nothing for %s", (_name, target) => {
    expect(hoveredLinkText(GMAIL, target)).toBeUndefined();
  });

  it.each([
    ["another site", "https://example.com/elsewhere"],
    ["another Google page", "https://www.google.com/gmail/about/policy/"],
    ["another path of Gmail", "https://mail.google.com/mail/u/1/#inbox"],
    ["an email address", "mailto:ada@example.com"],
  ])("shows %s as it is", (_name, target) => {
    expect(hoveredLinkText(GMAIL, target)).toBe(target);
  });

  it("shows a URL of the longest length whole", () => {
    const target = `https://example.com/${"a".repeat(HOVERED_LINK_MAX_LENGTH - 20)}`;

    expect(hoveredLinkText(GMAIL, target)).toBe(target);
  });

  it("cuts a longer URL in the middle, keeping its host and its end", () => {
    const target = `https://example.com/${"a".repeat(200)}/end.pdf`;
    const text = hoveredLinkText(GMAIL, target) ?? "";

    expect([...text]).toHaveLength(HOVERED_LINK_MAX_LENGTH);
    expect(text).toMatch(/^https:\/\/example\.com\/a+…a+\/end\.pdf$/u);
  });
});

describe("the script that draws the pill", () => {
  it("carries the text as JSON data, so a quote in it cannot end the string", () => {
    const text = `https://example.com/"),alert(1),("`;

    expect(hoveredLinkScript({ text, dark: true })).toContain(
      `(${JSON.stringify({ text, dark: true })})`
    );
    expect(hoveredLinkScript(undefined)).toMatch(/\(null\)$/u);
  });
});
