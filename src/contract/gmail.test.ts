import { describe, expect, it } from "vitest";

import { pageHooks } from "#core/gmail-hooks.ts";
import { gmailStylesheets } from "#core/gmail-stylesheets.ts";

import {
  GMAIL_FEATURES_SCHEMA,
  GMAIL_HEALTH_SCHEMA,
  isGmailFeatures,
  isGmailSetup,
} from "./gmail.ts";

const FEATURES = {
  hideInboxFooter: false,
  hidePromoBanner: true,
  hideUpgradeButton: false,
  hideOutOfOfficeBanner: false,
  reverseConversation: false,
  moveAttachmentsToTop: false,
  showTrimmedContent: true,
  extendDarkTheme: true,
  showSenderIcons: true,
  loadClippedMessages: false,
  replyForwardInPopOut: false,
  openComposeInNewWindow: true,
};

describe(isGmailFeatures, () => {
  it("agrees with main's schema on what a features message is", () => {
    const samples: unknown[] = [
      FEATURES,
      { ...FEATURES, hideInboxFooter: "yes" },
      { ...FEATURES, extra: true },
      { hideInboxFooter: true },
      [],
      null,
      undefined,
      "features",
      1,
    ];

    for (const sample of samples) {
      expect(isGmailFeatures(sample)).toBe(
        GMAIL_FEATURES_SCHEMA.safeParse(sample).success
      );
    }

    expect(isGmailFeatures(FEATURES)).toBeTruthy();
  });
});

describe(isGmailSetup, () => {
  const stylesheets = Object.fromEntries(
    Object.keys(FEATURES).map((feature) => [feature, `/* ${feature} */`])
  );

  const hook = {
    name: "footer",
    selectors: [".a", ".b"],
    witness: ".c",
    requiredIn: ["list"],
  };
  const { witness: _witness, ...unwitnessed } = hook;
  const hooks = [hook, unwitnessed];

  /** Whether a setup with that name for the clipped frame passes. */
  const takes = (clippedTitle: unknown) =>
    isGmailSetup({ stylesheets, hooks, clippedTitle });

  it("holds a stylesheet for every feature and nothing else, and its hooks", () => {
    expect(isGmailSetup({ stylesheets, hooks })).toBeTruthy();
    expect(
      isGmailSetup({ stylesheets, hooks: [{ ...hook, witness: undefined }] })
    ).toBeTruthy();
    expect(isGmailSetup({ stylesheets, hooks: [] })).toBeTruthy();
    expect(
      isGmailSetup({
        stylesheets: { ...stylesheets, replyForwardInPopOut: "" },
        hooks,
      })
    ).toBeTruthy();
  });

  it("takes the setup main sends", () => {
    expect(
      isGmailSetup({ stylesheets: gmailStylesheets(), hooks: pageHooks() })
    ).toBeTruthy();
  });

  it("refuses a missing or extra sheet, a sheet that is no string, null and an array", () => {
    const { hideInboxFooter: _missing, ...short } = stylesheets;

    for (const sample of [
      { stylesheets: short, hooks },
      { stylesheets: { ...stylesheets, extra: "" }, hooks },
      { stylesheets: { ...stylesheets, hidePromoBanner: 1 }, hooks },
      { stylesheets: null, hooks },
      { stylesheets: [], hooks },
      { hooks },
      null,
      [],
    ]) {
      expect(isGmailSetup(sample)).toBeFalsy();
    }
  });

  it("takes a name for the clipped frame of up to 200 characters, or none, and refuses any other", () => {
    expect(
      ["Entire message", "x".repeat(200), "", undefined].map(takes)
    ).toStrictEqual([true, true, true, true]);
    expect(["x".repeat(201), 1, null].map(takes)).toStrictEqual([
      false,
      false,
      false,
    ]);
  });

  it("refuses hooks that are missing, no array, or hold a malformed hook", () => {
    for (const malformed of [
      undefined,
      {},
      "hooks",
      [null],
      [[]],
      [{ ...hook, name: 1 }],
      [unwitnessed, { ...hook, selectors: ".a" }],
      [{ ...hook, selectors: [".a", 1] }],
      [{ ...hook, witness: [".c"] }],
      [{ ...hook, requiredIn: "list" }],
      [{ ...hook, requiredIn: [1] }],
      [unwitnessed, { name: "footer", selectors: [] }],
    ]) {
      expect(isGmailSetup({ stylesheets, hooks: malformed })).toBeFalsy();
    }
  });
});

describe("the health report's schema", () => {
  const health = {
    views: ["list", "thread"],
    hooks: {
      footer: "broken",
      promo: "absent",
      upgrade: "matched",
      conversation: "matched",
      attachments: "absent",
      trimmed: "absent",
      trimmedToggle: "absent",
      refresh: "matched",
      darkPane: "absent",
      darkPaneText: "absent",
      darkSubject: "absent",
      darkSender: "absent",
      darkCompose: "absent",
      darkReply: "absent",
      darkComposePills: "absent",
      darkComposeText: "absent",
      darkComposePaint: "absent",
      darkMessagePaint: "absent",
      darkPaneEdge: "absent",
      darkAttachmentTile: "absent",
      darkAttachmentText: "absent",
      editorCard: "absent",
      bodyCard: "absent",
      darkMenu: "absent",
      darkMenuText: "absent",
      darkMenuPaint: "absent",
      darkDialog: "absent",
      darkDialogText: "absent",
      sentNotice: "absent",
      sentUndo: "absent",
      sender: "matched",
      clipped: "absent",
      replyRow: "absent",
      unreadCount: "absent",
      composeButton: "matched",
      outOfOffice: "absent",
    },
    ms: 2,
  };

  it("takes a report of every hook by a view the registry knows", () => {
    expect(GMAIL_HEALTH_SCHEMA.safeParse(health).success).toBeTruthy();
  });

  it("takes the note of an unreadable theme, and no other theme", () => {
    expect(
      GMAIL_HEALTH_SCHEMA.safeParse({ ...health, theme: "unreadable" }).success
    ).toBeTruthy();
    expect(
      GMAIL_HEALTH_SCHEMA.safeParse({ ...health, theme: "dark" }).success
    ).toBeFalsy();
  });

  it("refuses a hook it does not know, a missing one, an unknown status or view, and anything more", () => {
    for (const sample of [
      { ...health, hooks: { ...health.hooks, avatar: "matched" } },
      { ...health, hooks: { footer: "broken" } },
      { ...health, hooks: { ...health.hooks, footer: "fine" } },
      { ...health, views: ["inbox"] },
      { ...health, address: "someone@example.com" },
      { ...health, ms: -1 },
      { ...health, ms: Number.POSITIVE_INFINITY },
    ]) {
      expect(GMAIL_HEALTH_SCHEMA.safeParse(sample).success).toBeFalsy();
    }
  });
});
