import { describe, expect, it } from "vitest";

import { APPS } from "./apps.ts";
import { allowsPermission, sessionPermissions } from "./permissions.ts";

const allows = (
  permission: string,
  requestingUrl: string,
  mediaTypes?: string[],
  topLevelUrl?: string
) =>
  allowsPermission(APPS, {
    permission,
    requestingUrl,
    ...(mediaTypes ? { mediaTypes } : {}),
    ...(topLevelUrl ? { topLevelUrl } : {}),
  });

const YOUTUBE = "https://www.youtube.com/embed/abc";

describe(allowsPermission, () => {
  it.each([
    ["fullscreen", "https://drive.google.com/drive/my-drive"],
    ["clipboard-sanitized-write", "https://docs.google.com/document/d/1"],
    ["fullscreen", "https://docs.google.com/presentation/d/1"],
    ["notifications", "https://calendar.google.com"],
    ["notifications", "https://meet.google.com/abc-defg-hij"],
    ["media", "https://meet.google.com/abc-defg-hij"],
    ["speaker-selection", "https://meet.google.com"],
    ["display-capture", "https://meet.google.com/abc-defg-hij"],
  ])("gives %s to %s", (permission, url) => {
    expect(allows(permission, url)).toBeTruthy();
  });

  it.each([
    ["notifications", "https://drive.google.com"],
    ["notifications", "https://mail.google.com/mail/u/0/"],
    ["media", "https://mail.google.com"],
    ["media", "https://calendar.google.com"],
    ["clipboard-read", "https://mail.google.com"],
    ["clipboard-read", "https://calendar.google.com"],
    ["geolocation", "https://meet.google.com"],
    ["openExternal", "https://mail.google.com"],
  ])("refuses %s to %s, which its app does not need", (permission, url) => {
    expect(allows(permission, url)).toBeFalsy();
  });

  it.each([
    "https://example.com",
    "https://accounts.google.com",
    "https://meet.google.com.example.com",
    "http://meet.google.com",
    "https://meet.google.com:8443",
    "not a url",
    "",
  ])("gives nothing to %s, which no app claims", (url) => {
    expect(allows("fullscreen", url)).toBeFalsy();
    expect(allows("media", url)).toBeFalsy();
    expect(allows("display-capture", url)).toBeFalsy();
  });

  it("gives screen capture to every app's own pages, the unlisted My Account's too, so Vids can record and Docs present", () => {
    expect(
      [
        "https://docs.google.com/videos/d/1/edit",
        "https://vids.google.com",
        "https://docs.google.com/document/d/1/edit",
        "https://mail.google.com/mail/u/0/",
        "https://calendar.google.com",
        "https://voice.google.com/u/0/calls",
        "https://myaccount.google.com",
      ].map((url) => allows("display-capture", url))
    ).toStrictEqual([true, true, true, true, true, true, true]);
  });

  it("judges screen capture by the frame that asks, refusing a third-party frame in Vids, Docs or Meet", () => {
    expect(
      [
        "https://docs.google.com/videos/d/1/edit",
        "https://docs.google.com/document/d/1/edit",
        "https://meet.google.com",
      ].map((page) => allows("display-capture", YOUTUBE, undefined, page))
    ).toStrictEqual([false, false, false]);
  });

  it("judges fullscreen by the page, so a video another site embeds in an app fills the screen", () => {
    expect(
      allows(
        "fullscreen",
        YOUTUBE,
        undefined,
        "https://mail.google.com/mail/u/0/"
      )
    ).toBeTruthy();
    expect(
      allows("fullscreen", YOUTUBE, undefined, "https://example.com/")
    ).toBeFalsy();
    expect(
      allows(
        "fullscreen",
        "https://drive.google.com",
        undefined,
        "https://example.com/"
      )
    ).toBeFalsy();
  });

  it("judges everything else by the frame that asks, whatever page it is in", () => {
    expect(
      allows(
        "clipboard-sanitized-write",
        YOUTUBE,
        undefined,
        "https://mail.google.com"
      )
    ).toBeFalsy();
    expect(
      allows("media", YOUTUBE, ["audio"], "https://meet.google.com")
    ).toBeFalsy();
    expect(
      allows(
        "notifications",
        "about:blank",
        undefined,
        "https://mail.google.com"
      )
    ).toBeFalsy();
  });

  it("gives Voice audio, video and the choice of speaker for its calls, and nothing to a third-party frame in it", () => {
    const voice = "https://voice.google.com/u/0/calls";

    expect([
      allows("media", voice, ["audio"]),
      allows("media", voice, ["audio", "video"]),
      allows("speaker-selection", voice),
      allows("notifications", voice),
      allows("media", voice, ["unknown"]),
      allows("media", YOUTUBE, ["audio"], voice),
      allows("speaker-selection", YOUTUBE, undefined, voice),
    ]).toStrictEqual([true, true, true, true, false, false, false]);
  });

  it("gives Meet audio and video, and nothing else riding on media", () => {
    expect(
      allows("media", "https://meet.google.com", ["audio", "video"])
    ).toBeTruthy();
    expect(allows("media", "https://meet.google.com", ["unknown"])).toBeFalsy();
  });
});

const notificationsFor = (requestingUrl: string, topLevelUrl?: string) => ({
  permission: "notifications",
  requestingUrl,
  ...(topLevelUrl === undefined ? {} : { topLevelUrl }),
});

const NOTIFYING_PAGES = [
  "https://calendar.google.com",
  "https://chat.google.com",
  "https://meet.google.com",
  "https://voice.google.com",
];

describe(sessionPermissions, () => {
  const NOTIFYING = APPS.filter((app) =>
    app.permissions.includes("notifications")
  ).map((app) => app.id);

  it("is given notifications by Calendar, Chat, Meet and Voice alone", () => {
    expect(NOTIFYING).toStrictEqual(["calendar", "chat", "meet", "voice"]);
  });

  it("refuses every request for notifications, switch on or off, so Chromium never shows its own", () => {
    for (const on of [true, false]) {
      const answer = sessionPermissions(APPS, () => on);

      for (const page of NOTIFYING_PAGES) {
        expect(answer(notificationsFor(page), true)).toBeFalsy();
      }
    }
  });

  it("grants the check of an app given notifications while their switch is on, and only then", () => {
    let on = true;
    const answer = sessionPermissions(APPS, () => on);

    expect(
      NOTIFYING_PAGES.map((page) => answer(notificationsFor(page), false))
    ).toStrictEqual([true, true, true, true]);
    expect(
      answer(notificationsFor("https://mail.google.com"), false)
    ).toBeFalsy();

    on = false;

    expect(
      NOTIFYING_PAGES.map((page) => answer(notificationsFor(page), false))
    ).toStrictEqual([false, false, false, false]);
  });

  it("judges a frame by its own origin, as v3 gave every origin: Meet's call frame in Chat and Chat's frame in Gmail read notifications granted, a third party's in Chat does not, and none is granted a request", () => {
    const answer = sessionPermissions(APPS, () => true);
    const frames = [
      notificationsFor(
        "https://meet.google.com/call",
        "https://chat.google.com"
      ),
      notificationsFor("https://chat.google.com", "https://mail.google.com"),
      notificationsFor("https://example.com", "https://chat.google.com"),
    ];

    expect([
      frames.map((frame) => answer(frame, false)),
      frames.map((frame) => answer(frame, true)),
    ]).toStrictEqual([
      [true, true, false],
      [false, false, false],
    ]);
  });

  it("answers every other permission as the apps allow it, request or check", () => {
    const answer = sessionPermissions(APPS, () => false);

    for (const request of [true, false]) {
      expect(
        answer(
          { permission: "media", requestingUrl: "https://meet.google.com" },
          request
        )
      ).toBeTruthy();
    }
  });
});

describe("reading the clipboard", () => {
  const answer = sessionPermissions(APPS, () => true);
  const ask = (permission: string, requestingUrl: string, request: boolean) =>
    answer({ permission, requestingUrl }, request);
  const EDITORS = [
    "https://docs.google.com/document/d/1/edit",
    "https://docs.google.com/spreadsheets/d/1/edit",
    "https://docs.google.com/presentation/d/1/edit",
    "https://docs.google.com/forms/d/1/edit",
    "https://docs.google.com/videos/d/1/edit",
  ];

  it("is given unasked to Docs, Sheets, Slides, Forms and Vids alone, which paste from their Edit menu", () => {
    expect(
      APPS.filter((app) => app.deprecatedPaste).map((app) => app.id)
    ).toStrictEqual(["docs", "forms", "sheets", "slides", "vids"]);
    expect(
      APPS.filter((app) => app.permissions.includes("clipboard-read")).map(
        (app) => app.id
      )
    ).toStrictEqual(["docs", "forms", "sheets", "slides", "vids"]);
  });

  it("grants the editors' pages the clipboard on request and check, and the old paste on check alone, which is all Electron asks of it", () => {
    for (const page of EDITORS) {
      expect([
        ask("clipboard-read", page, true),
        ask("clipboard-read", page, false),
        ask("deprecated-sync-clipboard-read", page, false),
        ask("deprecated-sync-clipboard-read", page, true),
      ]).toStrictEqual([true, true, true, false]);
    }
  });

  it.each([
    "https://mail.google.com/mail/u/0/",
    "https://calendar.google.com",
    "https://drive.google.com",
    "https://www.youtube.com/embed/abc",
    "https://docs.google.com.example.com/document/d/1",
    "about:blank",
  ])("refuses both to %s, request or check", (page) => {
    expect([
      ask("clipboard-read", page, true),
      ask("clipboard-read", page, false),
      ask("deprecated-sync-clipboard-read", page, false),
    ]).toStrictEqual([false, false, false]);
  });

  it("is granted, of every origin an app claims, to the editors' own five hosts alone, never to their user content hosts", () => {
    const origins = [
      ...new Set(APPS.flatMap((app) => app.claims.map(({ origin }) => origin))),
    ];

    for (const permission of [
      "clipboard-read",
      "deprecated-sync-clipboard-read",
    ]) {
      expect(
        origins.filter((origin) => ask(permission, origin, false))
      ).toStrictEqual([
        "https://docs.google.com",
        "https://forms.google.com",
        "https://sheets.google.com",
        "https://slides.google.com",
        "https://vids.google.com",
      ]);
    }
  });
});
