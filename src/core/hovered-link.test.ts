import { describe, expect, it } from "vitest";

import {
  HOVERED_LINK_MAX_LENGTH,
  hoveredLinkScript,
  hoveredLinkText,
} from "./hovered-link.ts";
import type { ShownLink } from "./shown-link.ts";

const GMAIL = "https://mail.google.com/mail/u/0/#inbox";

const shown = (target: string) => {
  const pill = hoveredLinkText(GMAIL, target);

  return pill && `${pill.origin}${pill.rest}`;
};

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

  it.each<[string, string, ShownLink]>([
    [
      "another site",
      "https://example.com/elsewhere?a=1#b",
      { origin: "https://example.com", rest: "/elsewhere?a=1#b" },
    ],
    [
      "another Google page",
      "https://www.google.com/gmail/about/policy/",
      { origin: "https://www.google.com", rest: "/gmail/about/policy/" },
    ],
    [
      "another path of Gmail",
      "https://mail.google.com/mail/u/1/#inbox",
      { origin: "https://mail.google.com", rest: "/mail/u/1/#inbox" },
    ],
    [
      "an email address, which has no host",
      "mailto:ada@example.com",
      { origin: "", rest: "mailto:ada@example.com" },
    ],
  ])("shows %s as it is", (_name, target, pill) => {
    expect(hoveredLinkText(GMAIL, target)).toStrictEqual(pill);
  });

  it("shows a URL of the longest length whole", () => {
    const target = `https://example.com/${"a".repeat(HOVERED_LINK_MAX_LENGTH - 20)}`;

    expect(shown(target)).toBe(target);
  });

  it("cuts a longer path in the middle, keeping the host whole and the end", () => {
    const pill = hoveredLinkText(
      GMAIL,
      `https://example.com/${"a".repeat(200)}/end.pdf`
    );

    expect(pill?.origin).toBe("https://example.com");
    expect([...`${pill?.origin}${pill?.rest}`]).toHaveLength(
      HOVERED_LINK_MAX_LENGTH
    );
    expect(pill?.rest).toMatch(/^\/a+…a+\/end\.pdf$/u);
  });

  it("cuts a long address with no host in the middle", () => {
    const text = shown(`mailto:${"a".repeat(200)}@example.com`) ?? "";

    expect([...text]).toHaveLength(HOVERED_LINK_MAX_LENGTH);
    expect(text).toMatch(/^mailto:a+…a+@example\.com$/u);
  });

  it.each([
    [
      "a user name that poses as a host",
      `https://accounts.google.com.signin-session-verification-security@evil.example/${"x".repeat(80)}/done`,
      "https://evil.example",
    ],
    [
      "a user name and password",
      "https://google.com:secret@evil.example/login",
      "https://evil.example",
    ],
    [
      "a short user name",
      "https://google.com@evil.example/login",
      "https://evil.example",
    ],
    [
      "a long subdomain, with a long path",
      `https://accounts.google.com.signin-session-verification-security.evil.example/${"x".repeat(80)}/done`,
      "https://accounts.google.com.signin-session-verification-security.evil.example",
    ],
  ])("shows the real host whole for %s", (_name, target, origin) => {
    const pill = hoveredLinkText(GMAIL, target);

    expect(pill?.origin).toBe(origin);
    expect(`${pill?.origin}${pill?.rest}`).not.toContain("@");
    expect([...`${pill?.origin}${pill?.rest}`].length).toBeLessThanOrEqual(
      HOVERED_LINK_MAX_LENGTH
    );
  });

  it("keeps the end of a host past the pill's length, where its registered name is", () => {
    const pill = hoveredLinkText(
      GMAIL,
      `https://${"a".repeat(60)}.${"b".repeat(60)}.evil.example/login`
    );

    expect(pill?.origin).toMatch(/^https:\/\/…a+\.b{60}\.evil\.example$/u);
    expect(pill?.rest).toBe("/…");
    expect([...`${pill?.origin}${pill?.rest}`]).toHaveLength(
      HOVERED_LINK_MAX_LENGTH
    );
  });
});

describe("the script that draws the pill", () => {
  it("carries the text as JSON data, so a quote in it cannot end the string", () => {
    const pill = { origin: "https://example.com", rest: `/"),alert(1),("` };

    expect(hoveredLinkScript(pill, false)).toContain(
      `(${JSON.stringify(pill)}, false)`
    );
    expect(hoveredLinkScript(undefined, false)).toMatch(/\(null, false\)$/u);
  });

  it("takes its colours from the theme it is told, never the page's colour scheme", () => {
    const pill = { origin: "https://example.com", rest: "/" };

    expect(hoveredLinkScript(pill, true)).toMatch(/, true\)$/u);
    expect(hoveredLinkScript(pill, false)).toMatch(/, false\)$/u);
    expect(hoveredLinkScript(pill, true)).toContain("div[data-dark]");
    expect(hoveredLinkScript(pill, true)).not.toContain("prefers-color-scheme");
  });
});
