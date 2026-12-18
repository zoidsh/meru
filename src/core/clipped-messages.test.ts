import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";

import {
  CLIPPED_FRAME_NAME,
  CLIPPED_FRAME_SHOWN,
  PRINT_VIEW_CSS,
  CLIPPED_LINK_MAX,
  clippedLink,
  createClippedFrameGuard,
  printViewUrl,
} from "./clipped-messages.ts";
import { findHook, guardedSelector } from "./gmail-hooks.ts";
import { featureStylesheet } from "./gmail-stylesheets.ts";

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
    expect(
      printViewUrl(
        LINK.replace("/mail/u/0/", "/mail/u/0/d/AEIkF2wX-abc/"),
        ORIGIN,
        "#msg-a:r123"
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
      LINK.replace("/mail/u/0/", "/mail/u/0/d/a%2Fb/"),
      LINK.replace("/mail/u/0/", "/mail/u/0/d/abc/popout"),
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

describe(clippedLink, () => {
  it("takes a web or mail link up to its length, and nothing else", () => {
    const long = `https://example.com/${"a".repeat(CLIPPED_LINK_MAX - 20)}`;

    expect(
      [
        "https://example.com/",
        "http://example.com/",
        "mailto:someone@example.com",
        long,
      ].map(clippedLink)
    ).toStrictEqual([
      "https://example.com/",
      "http://example.com/",
      "mailto:someone@example.com",
      long,
    ]);
    expect(
      [
        `${long}a`,
        "chrome://settings/",
        "file:///etc/passwd",
        "data:text/html,x",
        "not a url",
        42,
        ["https://example.com/"],
        undefined,
      ].map(clippedLink)
    ).toStrictEqual(Array.from({ length: 8 }));
  });

  it("gives the URL as parsed, never the payload as sent", () => {
    expect(
      [
        "https://exam\nple.com/pa\tth",
        "  https://example.com/a b",
        "mailto:some\tone@example.com",
      ].map(clippedLink)
    ).toStrictEqual([
      "https://example.com/path",
      "https://example.com/a%20b",
      "mailto:someone@example.com",
    ]);
  });
});

describe(createClippedFrameGuard, () => {
  const page = `${ORIGIN}/mail/u/0/#inbox/t1`;
  const name = `${CLIPPED_FRAME_NAME}1`;
  const first = {
    name,
    frameId: 1,
    url: LINK,
    byFrame: false,
    redirect: false,
  };

  it("lets each of Meru's frames go once, to a print view on the page's own origin", () => {
    const guard = createClippedFrameGuard();

    expect(
      [1, 2, 3].map((frameId) => guard({ ...first, frameId }, page))
    ).toStrictEqual(["allow", "allow", "allow"]);
    expect(
      guard({ ...first, frameId: 4, url: `${ORIGIN}/mail/u/0/#inbox` }, page)
    ).toBe("deny");
    expect(
      guard(
        {
          ...first,
          frameId: 5,
          url: LINK.replace(ORIGIN, "https://evil.example"),
        },
        page
      )
    ).toBe("deny");
    expect([
      guard({ ...first, frameId: 6 }, "about:blank"),
      guard({ ...first, frameId: 7 }, ""),
    ]).toStrictEqual(["deny", "deny"]);
  });

  it("refuses each later navigation and every redirect, even to the same print view", () => {
    const guard = createClippedFrameGuard();

    expect(
      [
        first,
        { ...first, redirect: true },
        first,
        // A redirect of the first load, before any other, to a print view too.
        { ...first, frameId: 2, redirect: true },
        // A refused first load does not let the frame try again.
        { ...first, frameId: 3, url: "https://example.com/" },
        { ...first, frameId: 3 },
      ].map((navigation) => guard(navigation, page))
    ).toStrictEqual(["allow", "deny", "deny", "deny", "deny", "deny"]);
  });

  it("answers a click on a link in the frame as a link for the default browser, whatever it names, when a link leaves Meru by its scheme", () => {
    const guard = createClippedFrameGuard();

    guard(first, page);

    expect(
      [
        "https://docs.google.com/document/d/1/edit",
        "https://accounts.google.com/AddSession",
        `${ORIGIN}/mail/u/0/?view=cm&fs=1&to=someone@example.com`,
        LINK,
        "http://example.com/",
        "mailto:someone@example.com",
        "chrome://settings/",
        "file:///etc/passwd",
        "data:text/html,x",
        "about:blank",
        "not a url",
      ].map((url) => guard({ ...first, url, byFrame: true }, page))
    ).toStrictEqual([
      "link",
      "link",
      "link",
      "link",
      "link",
      "link",
      "deny",
      "deny",
      "deny",
      "deny",
      "deny",
    ]);
    // The page moving the frame, or a redirect, is no click.
    expect(guard({ ...first, url: "https://example.com/" }, page)).toBe("deny");
    expect(
      guard(
        {
          ...first,
          url: "https://example.com/",
          byFrame: true,
          redirect: true,
        },
        page
      )
    ).toBe("deny");
  });

  it("leaves every other frame of the page alone", () => {
    const guard = createClippedFrameGuard();

    expect(
      ["widget", ""].flatMap((other) => [
        guard({ ...first, name: other, url: "https://example.com/" }, page),
        guard(
          {
            ...first,
            name: other,
            url: "https://example.com/",
            redirect: true,
          },
          page
        ),
      ])
    ).toStrictEqual(["allow", "allow", "allow", "allow"]);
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

  it("finds Gmail's notice beside a body Gmail keeps in a wrapper of its direction, as live", () => {
    const { document } = parseHTML(
      `<html><body><div data-message-id="#msg-a:r1"><div class="ii gt"><div class="a3s aiL"><div dir="ltr"><p>Text</p><div><div class="iX"><a href="${LINK}">Deeper</a></div></div></div>${NOTICE}</div></div></div></body></html>`
    );

    expect(matches(document).map((link) => link.textContent)).toStrictEqual([
      "View entire message",
    ]);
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
