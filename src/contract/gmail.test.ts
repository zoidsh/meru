import { describe, expect, it } from "vitest";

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
  reverseConversation: false,
  moveAttachmentsToTop: false,
  showTrimmedContent: true,
  extendDarkTheme: true,
  showSenderIcons: true,
  loadClippedMessages: false,
  replyForwardInPopOut: false,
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

  it("holds a stylesheet for every feature and nothing else", () => {
    expect(isGmailSetup({ stylesheets })).toBeTruthy();
    expect(
      isGmailSetup({
        stylesheets: { ...stylesheets, replyForwardInPopOut: "" },
      })
    ).toBeTruthy();
  });

  it("refuses a missing or extra sheet, a sheet that is no string, null and an array", () => {
    const { hideInboxFooter: _missing, ...short } = stylesheets;

    for (const sample of [
      { stylesheets: short },
      { stylesheets: { ...stylesheets, extra: "" } },
      { stylesheets: { ...stylesheets, hidePromoBanner: 1 } },
      { stylesheets: null },
      { stylesheets: [] },
      {},
      null,
      [],
    ]) {
      expect(isGmailSetup(sample)).toBeFalsy();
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
      darkCompose: "absent",
      darkReply: "absent",
      darkComposePills: "absent",
      darkComposeText: "absent",
      darkComposePaint: "absent",
      darkMessagePaint: "absent",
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
    },
    ms: 2,
  };

  it("takes a report of every hook by a view the registry knows", () => {
    expect(GMAIL_HEALTH_SCHEMA.safeParse(health).success).toBeTruthy();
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
