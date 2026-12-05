import { describe, expect, it } from "vitest";

import {
  isSenderDomain,
  isSenderIconUrl,
  senderDomain,
  senderIconType,
  senderIconUrl,
} from "./sender-icons.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const GIF = "data:image/gif;base64,R0lGODlh";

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
