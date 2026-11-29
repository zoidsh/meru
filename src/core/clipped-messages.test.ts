import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";

import {
  CLIPPED_FRAME_NAME,
  CLIPPED_FRAME_SHOWN,
  PRINT_VIEW_CSS,
  allowsFrameNavigation,
  printViewUrl,
} from "./clipped-messages.ts";
import { featureStylesheet, findHook, guardedSelector } from "./gmail-hooks.ts";

const ORIGIN = "https://mail.google.com";

const LINK = `${ORIGIN}/mail/u/0/?ui=2&ik=abc&view=lg&permmsgid=msg-a:r123`;

describe(printViewUrl, () => {
  it("takes Gmail's own link to the print view of the enclosing message", () => {
    expect(printViewUrl(LINK, ORIGIN, "#msg-a:r123")).toBe(LINK);
    expect(
      printViewUrl(
        `${ORIGIN}/mail/u/1/?ui=2&ik=abc&view=lg&permmsgid=msg-f:9`,
        ORIGIN,
        "#msg-f:9"
      )
    ).toBeDefined();
    // Main, which knows no message, checks the rest.
    expect(printViewUrl(LINK, ORIGIN)).toBe(LINK);
  });

  it("refuses a link to another message, or with no message to check against", () => {
    expect(printViewUrl(LINK, ORIGIN, "#msg-a:r124")).toBeUndefined();
    expect(printViewUrl(LINK, ORIGIN, "msg-a:r123")).toBeUndefined();
    expect(printViewUrl(LINK, ORIGIN, "")).toBeUndefined();
    expect(printViewUrl(LINK, ORIGIN, null)).toBeUndefined();
  });

  it("refuses hostile links: another origin, credentials, another path, view or scheme, and repeated or missing parameters", () => {
    for (const href of [
      LINK.replace(ORIGIN, "https://mail.google.com.example.com"),
      LINK.replace(ORIGIN, "https://evil.example"),
      LINK.replace(ORIGIN, "http://mail.google.com"),
      LINK.replace(ORIGIN, "https://mail.google.com:8443"),
      LINK.replace("https://", "https://user:pass@"),
      LINK.replace("https://", "https://user@"),
      LINK.replace("/mail/u/0/", "/mail/u/0/popout"),
      LINK.replace("/mail/u/0/", "/"),
      LINK.replace("/mail/u/0/", "/mail/u/0/../../x/"),
      LINK.replace("view=lg", "view=pt"),
      LINK.replace("view=lg", "view=lg&view=pt"),
      `${LINK}&view=lg`,
      LINK.replace("&permmsgid=msg-a:r123", ""),
      LINK.replace("permmsgid=msg-a:r123", "permmsgid="),
      `${LINK}&permmsgid=msg-a:r9`,
      `javascript:alert(1)//${LINK}`,
      `data:text/html,${LINK}`,
      "",
      "not a url",
    ]) {
      expect(printViewUrl(href, ORIGIN, "#msg-a:r123")).toBeUndefined();
    }
  });

  it("refuses every link on a page of an opaque origin", () => {
    expect(printViewUrl(LINK, "null", "#msg-a:r123")).toBeUndefined();
    expect(
      printViewUrl("file:///mail/u/0/?view=lg&permmsgid=a", "null")
    ).toBeUndefined();
  });
});

describe(allowsFrameNavigation, () => {
  const page = `${ORIGIN}/mail/u/0/#inbox/t1`;

  it("keeps Meru's frame on a print view of the page's own origin", () => {
    const frame = `${CLIPPED_FRAME_NAME}1`;

    expect(
      [
        LINK,
        `${ORIGIN}/mail/u/0/#inbox`,
        "https://example.com/",
        "https://www.google.com/url?q=https://example.com/",
        LINK.replace(ORIGIN, "https://evil.example"),
      ].map((url) => allowsFrameNavigation(frame, url, page))
    ).toStrictEqual([true, false, false, false, false]);
    expect([
      allowsFrameNavigation(frame, LINK, "about:blank"),
      allowsFrameNavigation(frame, LINK, ""),
    ]).toStrictEqual([false, false]);
  });

  it("leaves every other frame of the page alone", () => {
    expect(
      ["widget", ""].map((name) =>
        allowsFrameNavigation(name, "https://example.com/", page)
      )
    ).toStrictEqual([true, true]);
  });
});

/** A message as Gmail draws one it clipped, its notice in the body's wrapper. */
const clipped = (notice: string, framed = false) =>
  parseHTML(
    `<html><body><div role="list"><div role="listitem"><div data-message-id="#msg-a:r1"><div class="ii gt">${framed ? `<iframe name="${CLIPPED_FRAME_NAME}1" ${CLIPPED_FRAME_SHOWN}></iframe>` : ""}<div class="a3s"><div><p>Text</p>${notice}</div></div></div></div></div></div><div contenteditable><div class="a3s"><div><div class="iX"><a href="${LINK}">In a draft</a></div></div></div></div></body></html>`
  ).document;

const NOTICE = `<div class="iX">[Message clipped] <a href="${LINK.replace("r123", "r1")}" target="_blank">View entire message</a></div>`;

describe("the clipped hook", () => {
  const hook = findHook("clipped");
  const matches = (document: ReturnType<typeof parseHTML>["document"]) =>
    hook.anchors.flatMap((anchor) => [
      ...document.querySelectorAll(guardedSelector(hook, anchor)),
    ]);

  it("finds Gmail's notice link in a message's body, never one in a draft", () => {
    expect(
      matches(clipped(NOTICE)).map((link) => link.textContent)
    ).toStrictEqual(["View entire message"]);
  });

  it("finds no print view link the sender put deeper in the body", () => {
    expect(
      matches(clipped(`<blockquote>${NOTICE}</blockquote>`))
    ).toStrictEqual([]);
  });

  it("hides a body only after a frame of Meru's that shows its message", () => {
    const rule = featureStylesheet("loadClippedMessages");
    const selector = rule.slice(0, rule.indexOf(" {"));

    expect(rule).toContain("display: none !important;");
    expect(clipped(NOTICE).querySelectorAll(selector)).toHaveLength(0);
    expect(clipped(NOTICE, true).querySelectorAll(selector)).toHaveLength(1);
  });
});

describe("the print view's stylesheet", () => {
  // The print view as Gmail serves it, cut to its structure.
  const print = parseHTML(
    `<html><body><div class="bodycontainer"><table id="account"></table><hr><div class="maincontent"><table id="subject"></table><hr><table class="message"><tbody><tr id="from"></tr><tr id="to"></tr><tr id="body"><td><h2>Text</h2></td></tr></tbody></table></div></div></body></html>`
  ).document;

  it("hides everything but the message's body", () => {
    const hidden = PRINT_VIEW_CSS.slice(0, PRINT_VIEW_CSS.indexOf("{"))
      .split(",")
      .flatMap((selector) => [...print.querySelectorAll(selector)])
      .map((element) => element.id || element.tagName.toLowerCase());

    expect(hidden.toSorted()).toStrictEqual(
      ["account", "from", "hr", "hr", "subject", "to"].toSorted()
    );
  });
});
