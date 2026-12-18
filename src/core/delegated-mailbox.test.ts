import { describe, expect, it } from "vitest";

import {
  isDelegatedAccountId,
  isDelegatedRoot,
  landedMailbox,
  mailboxHome,
} from "./delegated-mailbox.ts";

const GMAIL = "https://mail.google.com";

describe(isDelegatedRoot, () => {
  it("takes the delegated mailbox's root, with a query or a hash", () => {
    for (const url of [
      `${GMAIL}/mail/u/0/d/AEIkF2wX-abc`,
      `${GMAIL}/mail/u/0/d/AEIkF2wX-abc/`,
      `${GMAIL}/mail/u/0/d/AEIkF2wX-abc/#inbox`,
      `${GMAIL}/mail/u/0/d/AEIkF2wX-abc?pli=1`,
    ]) {
      expect(isDelegatedRoot(new URL(url))).toBeTruthy();
    }
  });

  it("leaves its pop-outs, another account's, an id of no known shape and the owner's to other rules", () => {
    for (const url of [
      `${GMAIL}/mail/u/0/d/abc/popout?ver=1#cmid%253D1`,
      `${GMAIL}/mail/u/0/d/abc/?ui=2&ik=1&view=lg&permmsgid=msg-a:r1`,
      `${GMAIL}/mail/u/0/d/abc/?ik=1&view=pt&search=all`,
      `${GMAIL}/mail/u/1/d/abc`,
      `${GMAIL}/mail/u/0/d/`,
      `${GMAIL}/mail/u/0/d/a%2F..`,
      `${GMAIL}/mail/u/0/d/${"a".repeat(257)}`,
      `${GMAIL}/mail/u/0/`,
    ]) {
      expect(isDelegatedRoot(new URL(url))).toBeFalsy();
    }
  });
});

describe(landedMailbox, () => {
  it("keeps the delegated mailbox the tab landed in, at its root or anywhere under it", () => {
    for (const url of [
      `${GMAIL}/mail/u/0/d/abc`,
      `${GMAIL}/mail/u/0/d/abc/#inbox/123`,
      `${GMAIL}/mail/u/0/d/abc/?view=lg&permmsgid=1`,
    ]) {
      expect(landedMailbox(url, GMAIL)).toStrictEqual({
        delegatedAccountId: "abc",
      });
    }
  });

  it("clears it on the owner's own mail pages", () => {
    for (const url of [
      `${GMAIL}/`,
      `${GMAIL}/mail`,
      `${GMAIL}/mail/`,
      `${GMAIL}/mail/u/0`,
      `${GMAIL}/mail/u/0/`,
      `${GMAIL}/mail/u/0/#inbox/123`,
      `${GMAIL}/mail/u/0/?authuser=0`,
    ]) {
      expect(landedMailbox(url, GMAIL)).toStrictEqual({
        delegatedAccountId: undefined,
      });
    }
  });

  it("leaves it on a mail shape not known to be the owner's, which could be a delegated one unseen", () => {
    for (const url of [
      `${GMAIL}/mail/u/1/#inbox`,
      `${GMAIL}/mail/u/12/`,
      `${GMAIL}/mail/b/123/u/0/#inbox`,
      `${GMAIL}/mail/mu/mp/1/`,
      `${GMAIL}/mail/u/01/`,
    ]) {
      expect(landedMailbox(url, GMAIL)).toBeUndefined();
    }
  });

  it("says nothing of a page off Gmail's mail: sign-in, another site or origin, another account's delegated mailbox, an id of no known shape", () => {
    for (const url of [
      "https://accounts.google.com/ServiceLogin?service=mail",
      "https://www.google.com/gmail/about/",
      "http://mail.google.com/mail/u/0/",
      `${GMAIL}/intl/en/mail/help/about.html`,
      `${GMAIL}/mail/u/1/d/abc`,
      `${GMAIL}/mail/u/0/d/a%3Fb`,
      "chrome-error://chromewebdata/",
      "not a url",
    ]) {
      expect(landedMailbox(url, GMAIL)).toBeUndefined();
    }
  });

  it("is the owner's own page alone that clears, never one that only starts like it", () => {
    for (const url of [`${GMAIL}/mail/u/0x/`, `${GMAIL}/mailbox`]) {
      expect(landedMailbox(url, GMAIL)).toBeUndefined();
    }
  });

  it("reads the origin it is given, as the suite's stand-in serves Gmail", () => {
    expect(
      landedMailbox(
        "http://127.0.0.1:4321/mail/u/0/d/abc",
        "http://127.0.0.1:4321"
      )
    ).toStrictEqual({ delegatedAccountId: "abc" });
    expect(
      landedMailbox(`${GMAIL}/mail/u/0/d/abc`, "http://127.0.0.1:4321")
    ).toBeUndefined();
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
