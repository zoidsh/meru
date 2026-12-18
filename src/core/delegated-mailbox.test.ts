import { describe, expect, it } from "vitest";

import {
  isDelegatedAccountId,
  mailboxHome,
  mailboxSwitch,
} from "./delegated-mailbox.ts";

const at = (url: string) => mailboxSwitch(new URL(url));

describe(mailboxSwitch, () => {
  it("reads the delegated mailbox's id from its path, with or without more after it", () => {
    for (const url of [
      "https://mail.google.com/mail/u/0/d/AEIkF2wX-abc",
      "https://mail.google.com/mail/u/0/d/AEIkF2wX-abc/",
      "https://mail.google.com/mail/u/0/d/AEIkF2wX-abc/#inbox",
      "https://mail.google.com/mail/u/0/d/AEIkF2wX-abc?pli=1",
    ]) {
      expect(at(url)).toStrictEqual({ delegatedAccountId: "AEIkF2wX-abc" });
    }
  });

  it("reads exactly the owner's root as the way back", () => {
    expect(at("https://mail.google.com/mail/u/0/")).toStrictEqual({
      delegatedAccountId: undefined,
    });

    for (const url of [
      "https://mail.google.com/mail/u/0",
      "https://mail.google.com/mail/u/0/#inbox",
      "https://mail.google.com/mail/u/0/?view=lg&permmsgid=1",
      "https://mail.google.com/mail/u/1/",
      "https://mail.google.com/mail/u/0/popout",
    ]) {
      expect(at(url)).toBeUndefined();
    }
  });

  it("reads no id of an unknown shape, which could reach outside its segment", () => {
    for (const url of [
      "https://mail.google.com/mail/u/0/d/",
      "https://mail.google.com/mail/u/0/d/a%2F..",
      "https://mail.google.com/mail/u/0/d/a%3Fb",
      `https://mail.google.com/mail/u/0/d/${"a".repeat(257)}`,
      "https://mail.google.com/mail/u/1/d/abc",
    ]) {
      expect(at(url)).toBeUndefined();
    }
  });

  it("leaves the delegated mailbox's own pop-outs alone", () => {
    for (const url of [
      "https://mail.google.com/mail/u/0/d/abc/popout?ver=1#cmid%253D1",
      "https://mail.google.com/mail/u/0/d/abc/?ui=2&ik=1&view=lg&permmsgid=msg-a:r1",
      "https://mail.google.com/mail/u/0/d/abc/?ik=1&view=pt&search=all",
    ]) {
      expect(at(url)).toBeUndefined();
    }
  });
});

describe(isDelegatedAccountId, () => {
  it("takes what a path segment holds unescaped, never a dot segment", () => {
    expect(
      ["abc", "A_b-c.d~e", "a".repeat(256)].map(isDelegatedAccountId)
    ).toStrictEqual([true, true, true]);
    expect(
      ["", ".", "..", "a/b", "a b", "a#b", 1, null].map(isDelegatedAccountId)
    ).toStrictEqual([false, false, false, false, false, false, false, false]);
  });
});

describe(mailboxHome, () => {
  it("is the delegated mailbox on the home's origin while there is one, else the home", () => {
    expect(mailboxHome("https://mail.google.com/mail/u/0", "abc")).toBe(
      "https://mail.google.com/mail/u/0/d/abc"
    );
    expect(mailboxHome("http://127.0.0.1:4321/", "abc")).toBe(
      "http://127.0.0.1:4321/mail/u/0/d/abc"
    );
    expect(mailboxHome("https://mail.google.com/mail/u/0")).toBe(
      "https://mail.google.com/mail/u/0"
    );
  });
});
