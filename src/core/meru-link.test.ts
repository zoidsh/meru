import { describe, expect, it } from "vitest";

import { APPS, standInApps } from "./apps.ts";
import {
  messageHash,
  messageIdOf,
  messageLink,
  readIncomingLink,
} from "./meru-link.ts";

const ID = "FMfcgzQhVWzcNswCzNbqBmBjxGmZBbbV";
const KTBX = "KtbxLzGLqQrBsJpCWdqHLDhgRxMWJrtVNq";
const HEX = "18c2f0a9b4d7e6f1";
const CALENDAR = "https://calendar.google.com/calendar/r/week";
const INBOX = "https://mail.google.com/mail/u/1/#inbox";
const open = (url: string) => `meru://open?url=${encodeURIComponent(url)}`;

const read = (url: string) => readIncomingLink(url, APPS);

describe(readIncomingLink, () => {
  it.each([
    [
      `meru://ana@example.com/message/${ID}`,
      { kind: "message", address: "ana@example.com", messageId: ID },
    ],
    [
      `meru://Ana.Smith@Example.COM/message/${KTBX}/`,
      { kind: "message", address: "ana.smith@example.com", messageId: KTBX },
    ],
    [
      `meru://ana%40example.com/message/${ID}`,
      { kind: "message", address: "ana@example.com", messageId: ID },
    ],
    [open(INBOX), { kind: "open", url: INBOX, web: false }],
    [
      `meru://ana@example.com/open/?url=${encodeURIComponent(INBOX)}`,
      { kind: "open", url: INBOX, web: false, address: "ana@example.com" },
    ],
    [
      open("https://mail.google.com/mail/"),
      { kind: "open", url: "https://mail.google.com/mail/", web: false },
    ],
    [
      open(`https://mail.google.com/mail/u/0/#search/plans/${ID}`),
      {
        kind: "open",
        url: `https://mail.google.com/mail/u/0/#search/plans/${ID}`,
        web: false,
      },
    ],
    [INBOX, { kind: "open", url: INBOX, web: true }],
    [
      "http://mail.google.com/mail/u/2/#starred",
      {
        kind: "open",
        url: "https://mail.google.com/mail/u/2/#starred",
        web: true,
      },
    ],
    [
      "mailto:ana@example.com",
      { kind: "mailto", url: "mailto:ana@example.com" },
    ],
  ])("reads %s", (url, expected) => {
    expect(read(url)).toStrictEqual(expected);
  });

  it.each([
    "#settings/accounts",
    "#inbox?compose=new",
    `#inbox/${ID}?compose=new`,
    `#inbox/${HEX}`,
    "#compose=new",
    "#search/x",
  ])(
    "opens Gmail without %j, which names neither a view nor a message",
    (hash) => {
      expect(read(`https://mail.google.com/mail/u/0/${hash}`)).toStrictEqual({
        kind: "open",
        url: "https://mail.google.com/mail/u/0/",
        web: true,
      });
    }
  );

  it.each([
    // Not Meru's, or not exactly its scheme.
    ["ftp://example.com/", "scheme"],
    [`MERU://ana@example.com/message/${ID}`, "scheme"],
    [`meru:ana@example.com/message/${ID}`, "scheme"],
    // oxlint-disable-next-line no-script-url -- the hostile input refused
    ["javascript:alert(1)", "scheme"],
    // Shapes v3 never wrote.
    ["meru://", "route"],
    [`meru://message/${ID}`, "route"],
    [`meru://ana@example.com/message`, "route"],
    [`meru://ana@example.com/message/${ID}/more`, "route"],
    ["meru://ana@example.com/settings", "route"],
    ["meru://ana@example.com/sign-out", "route"],
    [`meru://open/x?url=${encodeURIComponent(INBOX)}`, "route"],
    // Addresses that are none.
    [`meru://ana@@example.com/message/${ID}`, "address"],
    [`meru://@example.com/message/${ID}`, "address"],
    [`meru://ana@localhost/message/${ID}`, "address"],
    [`meru://ana@exa%2Fmple.com/message/${ID}`, "address"],
    [`meru://ana@ex%ZZample.com/message/${ID}`, "address"],
    [`meru://${"a".repeat(250)}@example.com/message/${ID}`, "address"],
    // Ids Gmail never gives.
    [`meru://ana@example.com/message/short`, "message-id"],
    // A thread's legacy id, which Gmail opens to its list.
    [`meru://ana@example.com/message/${HEX}`, "message-id"],
    [`meru://ana@example.com/message/${HEX.toUpperCase()}`, "message-id"],
    [`meru://ana@example.com/message/${"a".repeat(101)}`, "message-id"],
    [`meru://ana@example.com/message/${ID.slice(0, 20)}-${ID}`, "message-id"],
    [`meru://ana@example.com/message/%2E%2E%2F${ID}`, "message-id"],
    [`meru://ana@example.com/message/${ID}?compose=new`, "query"],
    // What open will not take.
    ["meru://open", "query"],
    ["meru://open?url=", "not-google-app"],
    [`${open(INBOX)}&url=${encodeURIComponent(INBOX)}`, "query"],
    [`${open(INBOX)}&then=settings`, "query"],
    [`meru://open?link=${encodeURIComponent(INBOX)}`, "query"],
    // Gmail's own commands and redirectors on its origin, and every other
    // app until a tab's navigations are guarded.
    [open("https://mail.google.com/mail/logout?hl=en"), "not-gmail-app"],
    [open("https://mail.google.com/mail/u/0/?logout"), "not-gmail-app"],
    [
      open("https://mail.google.com/mail/u/0/?view=cm&to=a@b.example"),
      "not-gmail-app",
    ],
    [
      open("https://mail.google.com/mail/u/0/?ui=2&view=att&th=x"),
      "not-gmail-app",
    ],
    [
      open("https://mail.google.com/url?q=https://example.com/"),
      "not-gmail-app",
    ],
    [open("https://mail.google.com/"), "not-gmail-app"],
    [open("https://mail.google.com/mail/u/0"), "not-gmail-app"],
    [open("https://mail.google.com/mail/u/x/"), "not-gmail-app"],
    [open("https://mail.google.com/mail/u/0/feed/atom"), "not-gmail-app"],
    [open("https://mail.usercontent.google.com/mail/u/0/"), "not-gmail-app"],
    [
      open("https://meet.google.com/linkredirect?dest=https://example.com/"),
      "not-gmail-app",
    ],
    [open(CALENDAR), "not-gmail-app"],
    [open("https://drive.google.com/drive/my-drive"), "not-gmail-app"],
    [open("https://docs.google.com/spreadsheets/d/x/edit"), "not-gmail-app"],
    ["https://mail.google.com/mail/u/0/?logout", "not-gmail-app"],
    ["http://mail.google.com/mail/logout?hl=en", "not-gmail-app"],
    [CALENDAR, "not-gmail-app"],
    ["https://drive.google.com/uc?export=download&id=x", "not-gmail-app"],
    [open("https://example.com/"), "not-google-app"],
    [open("https://evil.example/calendar.google.com/"), "not-google-app"],
    [open("https://calendar.google.com.evil.example/"), "not-google-app"],
    [open("https://ana@calendar.google.com/"), "not-google-app"],
    [open("http://calendar.google.com/"), "not-google-app"],
    [open("https://accounts.google.com/AddSession"), "not-google-app"],
    [open("https://accounts.google.com/Logout"), "not-google-app"],
    [
      open("https://www.google.com/url?q=https://example.com/"),
      "not-google-app",
    ],
    [
      open(
        "https://drive.usercontent.google.com/download?id=x&export=download"
      ),
      "not-gmail-app",
    ],
    [open("file:///etc/passwd"), "not-google-app"],
    // oxlint-disable-next-line no-script-url -- the hostile input refused
    [open("javascript:alert(1)"), "not-google-app"],
    [open("meru://open?url=x"), "not-google-app"],
    // Web links Meru does not show.
    ["https://example.com/", "not-google-app"],
    ["https://accounts.google.com/AddSession", "not-google-app"],
    ["https://chat.google.com/u/0/api/get_attachment_url", "not-google-app"],
    ["http://example.com/calendar.google.com", "not-google-app"],
    // Text no link holds.
    [`meru://ana@example.com/message/${ID}\n`, "malformed"],
    [`meru://ana@example.com/message/${ID}\u0085`, "malformed"],
    [`meru://ana@example.com/message/\uD800${ID}`, "malformed"],
    [open(`${CALENDAR}?q=${"a".repeat(9000)}`), "malformed"],
  ])("refuses %s, saying why", (url, reason) => {
    expect(read(url)).toStrictEqual({ kind: "refused", reason });
  });

  it("opens Gmail only on the origin the registry it is given claims, as the suite's stand-in", () => {
    const apps = standInApps({ gmail: "http://127.0.0.1:4000/" });

    expect(
      readIncomingLink(open("http://127.0.0.1:4000/mail/u/0/#sent"), apps)
    ).toStrictEqual({
      kind: "open",
      url: "http://127.0.0.1:4000/mail/u/0/#sent",
      web: false,
    });
    expect(readIncomingLink(open(INBOX), apps)).toStrictEqual({
      kind: "refused",
      reason: "not-google-app",
    });
  });
});

describe(messageIdOf, () => {
  const gmail = "https://mail.google.com/mail/u/0/";

  it.each([
    [`#inbox/${ID}`, ID],
    [`#all/${KTBX}`, KTBX],
    [`#sent/${ID}?compose=new`, ID],
    [`#search/from%3Aana/${ID}`, ID],
    [`#label/Work%2FProjects/${ID}`, ID],
    [`#category/social/${ID}`, ID],
  ])("reads the message of %s", (hash, id) => {
    expect(messageIdOf(`${gmail}${hash}`)).toBe(id);
  });

  it.each([
    "",
    "#inbox",
    "#search/somelongsearchterm",
    "#label/SomeLongLabelName123",
    `#inbox/${ID}/extra`,
    `#inbox/${HEX}`,
    "#settings/general",
    "#compose",
  ])("finds none in %j", (hash) => {
    expect(messageIdOf(`${gmail}${hash}`)).toBeUndefined();
  });
});

describe(messageLink, () => {
  it("writes v3's form, which reads back as the same message", () => {
    const link = messageLink("Ana@Example.com", ID);

    expect(link).toBe(`meru://ana@example.com/message/${ID}`);
    expect(read(link)).toStrictEqual({
      kind: "message",
      address: "ana@example.com",
      messageId: ID,
    });
    expect(messageHash(ID)).toBe(`#inbox/${ID}`);
  });
});
