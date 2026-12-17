import { describe, expect, it } from "vitest";

import { APPS } from "./apps.ts";
import type { App } from "./apps.ts";
import {
  LANDING_ORIGINS,
  allowsGuard,
  signInTarget,
  signInUrl,
} from "./sign-in-redirect.ts";
import { SIGN_IN_ORIGINS } from "./window-open.ts";

const SIGN_IN = SIGN_IN_ORIGINS[0] ?? "";

const app = (id: string) => {
  const found = APPS.find((candidate) => candidate.id === id);

  if (!found) {
    throw new Error(`The registry has no ${id}`);
  }

  return found;
};

const GMAIL = app("gmail");

const MEET = app("meet");

describe(signInUrl, () => {
  it("sends Gmail's tab to Gmail's sign-in", () => {
    expect(signInUrl(GMAIL, SIGN_IN)).toBe(
      "https://accounts.google.com/ServiceLogin?service=mail"
    );
  });

  it("sends any other app's tab to sign-in that comes back to the app's home", () => {
    expect(signInUrl(MEET, SIGN_IN)).toBe(
      "https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmeet.google.com"
    );

    const encoded: App = {
      ...MEET,
      home: "http://127.0.0.1:8080/a b?x=1&y=2#z",
    };

    expect(signInUrl(encoded, "http://127.0.0.1:9090")).toBe(
      "http://127.0.0.1:9090/ServiceLogin?continue=http%3A%2F%2F127.0.0.1%3A8080%2Fa%20b%3Fx%3D1%26y%3D2%23z"
    );
  });
});

describe(signInTarget, () => {
  const google = {
    landingOrigins: LANDING_ORIGINS,
    signInOrigin: SIGN_IN,
    app: GMAIL,
  };

  it.each([
    "https://www.google.com/gmail/about/",
    "https://workspace.google.com/products/meet/",
  ])("sends a redirect to Google's landing page %s to sign-in", (url) => {
    expect(signInTarget(url, google)).toBe(
      "https://accounts.google.com/ServiceLogin?service=mail"
    );
  });

  it("matches a landing origin with a port by its port too", () => {
    const standIn = {
      landingOrigins: ["http://127.0.0.1:4100"],
      signInOrigin: "http://127.0.0.1:4200",
      app: MEET,
    };

    expect(signInTarget("http://127.0.0.1:4100/gmail/about/", standIn)).toBe(
      "http://127.0.0.1:4200/ServiceLogin?continue=https%3A%2F%2Fmeet.google.com"
    );
    expect(
      signInTarget("http://127.0.0.1:4101/gmail/about/", standIn)
    ).toBeUndefined();
  });

  it.each([
    // Another origin that starts the same, or the same host over http.
    "https://www.google.com.au/",
    "https://workspace.google.com.evil.example/",
    "http://www.google.com/",
    // Google setting its sign-in cookie on its own origin.
    "https://www.google.com/accounts/SetSID?ssdc=1",
    "https://accounts.google.com/ServiceLogin",
    "https://mail.google.com/mail/u/0",
    "not a url",
  ])("lets a redirect to %s through", (url) => {
    expect(signInTarget(url, google)).toBeUndefined();
  });

  const inTab = (id: string) => ({ ...google, app: app(id) });

  it("sends a signed-out Apps Script tab to sign-in at its first hop, www.google.com, before it reaches developers.google.com", () => {
    expect(
      signInTarget("https://www.google.com/script/start/", inTab("appsScript"))
    ).toBe(
      "https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fscript.google.com"
    );
  });

  it.each([
    "https://edu.google.com/intl/en-US/workspace-for-education/products/classroom/",
    "https://edu.google.com/intl/ALL_uk/workspace-for-education/products/classroom",
    "https://edu.google.com/workspace-for-education/products/classroom/?hl=de",
  ])(
    "sends a Classroom tab's redirect to Classroom's landing page %s to sign-in",
    (url) => {
      expect(signInTarget(url, inTab("classroom"))).toBe(
        "https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fclassroom.google.com"
      );
    }
  );

  it("lets through a redirect to that page in another app's tab, and to any other page of its site in Classroom's", () => {
    const landing =
      "https://edu.google.com/intl/en-US/workspace-for-education/products/classroom/";

    expect([
      signInTarget(landing, inTab("drive")),
      signInTarget(landing, google),
      signInTarget(
        "https://edu.google.com/intl/en-US/workspace-for-education/editions/",
        inTab("classroom")
      ),
      signInTarget("https://edu.google.com/", inTab("classroom")),
      signInTarget(
        "https://developers.google.com/apps-script/",
        inTab("appsScript")
      ),
      signInTarget(
        "http://edu.google.com/workspace-for-education/products/classroom/",
        inTab("classroom")
      ),
    ]).toStrictEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it.each([
    "https://workspace.google.com/products/voice/",
    "https://workspace.google.com/products/voice",
    "https://workspace.google.com/intl/en-US/products/voice/?hl=en",
  ])(
    "lets a Voice tab's redirect to Voice's own page %s through, which an account without Voice gets signed in or not",
    (url) => {
      expect(signInTarget(url, inTab("voice"))).toBeUndefined();
    }
  );

  it("sends that page to sign-in in any other app's tab, and any other landing page in Voice's", () => {
    const voicePage = "https://workspace.google.com/products/voice/";
    const toVoiceSignIn =
      "https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fvoice.google.com";

    expect([
      signInTarget(voicePage, google),
      signInTarget(voicePage, inTab("meet")),
      signInTarget(
        "https://workspace.google.com/products/meet/",
        inTab("voice")
      ),
      signInTarget("https://workspace.google.com/", inTab("voice")),
      signInTarget(
        "https://workspace.google.com/products/voice/pricing/",
        inTab("voice")
      ),
      signInTarget("https://www.google.com/voice/", inTab("voice")),
    ]).toStrictEqual([
      "https://accounts.google.com/ServiceLogin?service=mail",
      "https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmeet.google.com",
      toVoiceSignIn,
      toVoiceSignIn,
      toVoiceSignIn,
      toVoiceSignIn,
    ]);
  });
});

describe(allowsGuard, () => {
  it("allows a guard while fewer than three were guarded in the last minute", () => {
    expect(allowsGuard([], 0)).toBeTruthy();
    expect(allowsGuard([0], 10_000)).toBeTruthy();
    expect(allowsGuard([0, 10_000], 20_000)).toBeTruthy();
    expect(allowsGuard([0, 10_000, 20_000], 30_000)).toBeFalsy();
  });

  it("allows one again once the oldest of three has left the minute", () => {
    expect(allowsGuard([0, 10_000, 20_000], 59_999)).toBeFalsy();
    expect(allowsGuard([0, 10_000, 20_000], 60_001)).toBeTruthy();
  });

  it("counts no time after now, as a clock set back leaves", () => {
    expect(allowsGuard([100_000, 110_000, 120_000], 50_000)).toBeTruthy();
    expect(allowsGuard([40_000, 45_000, 120_000], 50_000)).toBeTruthy();
    expect(allowsGuard([40_000, 45_000, 48_000], 50_000)).toBeFalsy();
  });
});
