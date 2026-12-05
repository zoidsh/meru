import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";

import { findHook, guardedSelector } from "./gmail-hooks.ts";
import { featureStylesheet } from "./gmail-stylesheets.ts";
import {
  isSenderDomain,
  isSenderIconUrl,
  senderDomain,
  senderIconType,
  senderIconUrl,
  senderIconsStylesheet,
} from "./sender-icons.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const GIF = "data:image/gif;base64,R0lGODlh";

/** Gmail's list as its live page draws a row's senders, cut to what the hook reads. */
const row = (id: string, ...addresses: string[]) =>
  `<tr role="row" id="${id}"><td><div class="yW">${addresses
    .map(
      (address) =>
        `<span class="bA4"><span class="yP" email="${address}">Name</span></span>`
    )
    .join(", ")}<span class="bx0">3</span></div></td></tr>`;

/**
 * A row whose senders share one `.bA4`, as Gmail also draws them, a span with
 * no address between each.
 */
const sharedRow = (id: string, ...addresses: string[]) =>
  `<tr role="row" id="${id}"><td><div class="yW"><span class="bA4">${addresses
    .map((address) => `<span class="yP" email="${address}">Name</span>`)
    .join('<span class="yP">, </span>')}</span></div></td></tr>`;

const list = (...rows: string[]) =>
  parseHTML(
    `<html><body><div gh="tl"><table><tbody>${rows.join("")}</tbody></table></div></body></html>`
  ).document;

/** The rows whose icon a stylesheet's rule draws, by the sender each rule takes. */
const drawn = (
  document: ReturnType<typeof parseHTML>["document"],
  stylesheet: string
) =>
  stylesheet
    .split("\n")
    .filter((rule) => rule !== "")
    .flatMap((rule) => {
      const selector = rule.slice(0, rule.indexOf("::before {"));

      return [...document.querySelectorAll(selector)].map(
        (sender) => sender.closest("tr")?.id
      );
    });

describe(isSenderDomain, () => {
  it("takes a host name of two labels or more in lower case", () => {
    for (const domain of [
      "example.com",
      "mail.example.co.uk",
      "xn--bcher-kva.example",
      "a-b.example",
      "1password.com",
    ]) {
      expect(isSenderDomain(domain)).toBeTruthy();
    }
  });

  it("refuses anything that could reach a file name, a selector or a query unescaped", () => {
    for (const domain of [
      "",
      "localhost",
      "Example.com",
      "example..com",
      ".example.com",
      "example.com.",
      "-a.example",
      "a-.example",
      "exa mple.com",
      'example.com"] *, x[y="',
      "example.com) } body { color: red",
      "../../etc/passwd",
      "example.com/x",
      "example.com?x=1&y",
      "example.com\\",
      "bücher.example",
      "10.0.0.1",
      `${"a".repeat(64)}.example`,
      `${"a.".repeat(127)}com`,
      undefined,
      42,
    ]) {
      expect(isSenderDomain(domain)).toBeFalsy();
    }
  });
});

describe(senderDomain, () => {
  it("is an address's domain in lower case, from its last @", () => {
    expect(senderDomain("Ada@Mail.Example.com")).toBe("mail.example.com");
    expect(senderDomain('"a@b"@example.org')).toBe("example.org");
  });

  it("is none for an address without a host name", () => {
    expect(senderDomain("example.com")).toBeUndefined();
    expect(senderDomain("@example.com")).toBeUndefined();
    expect(senderDomain("ada@localhost")).toBeUndefined();
    expect(senderDomain("ada@")).toBeUndefined();
  });
});

describe(senderIconUrl, () => {
  it("asks for the domain encoded, at 32 pixels", () => {
    expect(
      senderIconUrl("https://www.google.com/s2/favicons", "example.com")
    ).toBe("https://www.google.com/s2/favicons?domain=example.com&sz=32");
    expect(senderIconUrl("http://127.0.0.1:1/x", "a&b=c")).toBe(
      "http://127.0.0.1:1/x?domain=a%26b%3Dc&sz=32"
    );
  });
});

const bytes = (...values: number[]) => new Uint8Array(values);

describe(senderIconType, () => {
  it("tells an icon by its first bytes", () => {
    expect(senderIconType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0))).toBe(
      "image/png"
    );
    expect(senderIconType(new TextEncoder().encode("GIF89a"))).toBe(
      "image/gif"
    );
    expect(senderIconType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(
      senderIconType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))
    ).toBe("image/webp");
    expect(senderIconType(bytes(0, 0, 1, 0, 1))).toBe("image/x-icon");
  });

  it("is none for an empty answer, a page or anything else", () => {
    expect(senderIconType(new Uint8Array())).toBeUndefined();
    expect(
      senderIconType(new TextEncoder().encode("<!doctype html>"))
    ).toBeUndefined();
    expect(
      senderIconType(new TextEncoder().encode("<svg xmlns="))
    ).toBeUndefined();
  });
});

describe(isSenderIconUrl, () => {
  it("takes a base64 data URL of an image type main writes, and nothing that could end the CSS string", () => {
    expect(isSenderIconUrl(PNG)).toBeTruthy();
    expect(isSenderIconUrl(GIF)).toBeTruthy();

    for (const url of [
      "data:image/svg+xml;base64,PHN2Zz4=",
      "data:text/html;base64,PGI+",
      'data:image/png;base64,iVBO") } body { color: red',
      "data:image/png;base64,iVBO\nx",
      "https://example.com/x.png",
      "data:image/png,raw",
      undefined,
    ]) {
      expect(isSenderIconUrl(url)).toBeFalsy();
    }
  });
});

describe(senderIconsStylesheet, () => {
  it("draws a domain's icon before the first sender of each of its rows alone, its domain's case aside", () => {
    const document = list(
      row("a1", "ada@example.com"),
      row("a2", "GRACE@EXAMPLE.COM", "linus@other.example"),
      row("b", "linus@other.example", "ada@example.com"),
      row("c", "ada@sub.example.com"),
      row("d", "ada@notexample.com"),
      sharedRow("e", "linus@other.example", "ada@example.com")
    );
    const stylesheet = senderIconsStylesheet(
      new Map([
        ["example.com", PNG],
        ["other.example", GIF],
      ])
    );

    expect(drawn(document, stylesheet)).toStrictEqual(["a1", "a2", "b", "e"]);
    expect(stylesheet).toContain(`url("${PNG}")`);
    expect(stylesheet).toContain(`url("${GIF}")`);
  });

  it("is empty for no icon, and leaves out a hostile domain or icon whole", () => {
    expect(senderIconsStylesheet(new Map())).toBe("");
    expect(
      senderIconsStylesheet(
        new Map([
          ['example.com"] *, body', PNG],
          ["example.com) } body { color: red } x(", PNG],
          ["example.org", 'data:image/png;base64,AA") } body { color: red'],
          ["example.org", "data:image/svg+xml;base64,PHN2Zz4="],
        ])
      )
    ).toBe("");
  });

  it("selects through the hook's guard, outside Gmail's list nothing", () => {
    const outside = parseHTML(
      `<html><body><table>${row("x", "ada@example.com")}</table></body></html>`
    ).document;

    expect(
      drawn(outside, senderIconsStylesheet(new Map([["example.com", PNG]])))
    ).toStrictEqual([]);
  });

  it("is one rule per domain, each on the hook's guarded anchor", () => {
    const [anchor] = findHook("sender").anchors;
    const stylesheet = senderIconsStylesheet(new Map([["example.com", PNG]]));

    expect(stylesheet).toBe(
      `${guardedSelector(findHook("sender"), anchor ?? "")}[email$="\\40 example.com" i]::before { background-image: url("${PNG}") !important; }`
    );
  });
});

describe("the feature's own rule", () => {
  it("keeps room before every row's first sender, whether or not it has an icon", () => {
    const document = list(
      row("a", "ada@example.com"),
      row("b", "linus@other.example", "ada@example.com"),
      sharedRow("c", "linus@other.example", "ada@example.com"),
      // A row that is only a draft: Gmail's label, with no address.
      `<tr role="row" id="d"><td><div class="yW"><span class="bA4"><span class="yP boq">Draft</span></span></div></td></tr>`
    );

    expect(drawn(document, featureStylesheet("showSenderIcons"))).toStrictEqual(
      ["a", "b", "c", "d"]
    );
  });
});
