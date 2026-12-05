import { describe, expect, it } from "vitest";

import { HOOK_GUARD, findHook, guardedSelector } from "./gmail-hooks.ts";
import {
  FEATURE_RULES,
  featureStylesheet,
  gmailStylesheets,
} from "./gmail-stylesheets.ts";
import { GMAIL_FEATURES } from "./gmail-views.ts";

describe("the feature rules", () => {
  it("name hooks the registry holds, with anchors of theirs", () => {
    // Docking a reply is a click listener, with no stylesheet.
    expect(
      GMAIL_FEATURES.filter((feature) => FEATURE_RULES[feature].length === 0)
    ).toStrictEqual(["replyForwardInPopOut"]);

    for (const feature of GMAIL_FEATURES) {
      for (const { hook, only = [] } of FEATURE_RULES[feature]) {
        expect(findHook(hook).name).toBe(hook);

        for (const anchor of only) {
          expect(findHook(hook).anchors).toContain(anchor);
        }
      }
    }
  });
});

/** The hides' stylesheets as they ship, which nothing may change. */
const SHIPPED_HIDES = {
  hideInboxFooter:
    '[role="contentinfo"]:has(a[href*="/gmail/about/policy/"]):not([gh="tl"], [data-legacy-thread-id], [data-message-id], [data-compose-id], [role="main"], [role="navigation"], input, textarea, [contenteditable], :has([gh="tl"], [data-legacy-thread-id], [data-message-id], [data-compose-id], [role="main"], [role="navigation"], input, textarea, [contenteditable]), [data-message-id] *, [data-compose-id] *, [contenteditable] *) { display: none !important; }\n.apa .apO:has(a[href*="/gmail/about/policy/"]):not([gh="tl"], [data-legacy-thread-id], [data-message-id], [data-compose-id], [role="main"], [role="navigation"], input, textarea, [contenteditable], :has([gh="tl"], [data-legacy-thread-id], [data-message-id], [data-compose-id], [role="main"], [role="navigation"], input, textarea, [contenteditable]), [data-message-id] *, [data-compose-id] *, [contenteditable] *) { display: none !important; }\n.apa .apc:has(a[href*="/settings/storage"]):not([gh="tl"], [data-legacy-thread-id], [data-message-id], [data-compose-id], [role="main"], [role="navigation"], input, textarea, [contenteditable], :has([gh="tl"], [data-legacy-thread-id], [data-message-id], [data-compose-id], [role="main"], [role="navigation"], input, textarea, [contenteditable]), [data-message-id] *, [data-compose-id] *, [contenteditable] *) { display: none !important; }',
  hidePromoBanner:
    '[role="main"] [data-rp-onramp-container]:not([gh="tl"], [data-legacy-thread-id], [data-message-id], [data-compose-id], [role="main"], [role="navigation"], input, textarea, [contenteditable], :has([gh="tl"], [data-legacy-thread-id], [data-message-id], [data-compose-id], [role="main"], [role="navigation"], input, textarea, [contenteditable]), [data-message-id] *, [data-compose-id] *, [contenteditable] *) { display: none !important; }',
  hideUpgradeButton:
    '[data-pep-id="global-pep-gmail"]:not([gh="tl"], [data-legacy-thread-id], [data-message-id], [data-compose-id], [role="main"], [role="navigation"], input, textarea, [contenteditable], :has([gh="tl"], [data-legacy-thread-id], [data-message-id], [data-compose-id], [role="main"], [role="navigation"], input, textarea, [contenteditable]), [data-message-id] *, [data-compose-id] *, [contenteditable] *) { display: none !important; }',
};

describe(featureStylesheet, () => {
  it("leaves each hide's stylesheet as shipped, byte for byte", () => {
    for (const [feature, stylesheet] of Object.entries(SHIPPED_HIDES)) {
      expect(featureStylesheet(feature as keyof typeof SHIPPED_HIDES)).toBe(
        stylesheet
      );
    }
  });

  it("is one rule per anchor of each rule's hook, its guarded match where it targets nothing else", () => {
    for (const feature of GMAIL_FEATURES) {
      const expected = FEATURE_RULES[feature].flatMap(
        ({ hook, only, target, declarations }) =>
          (only ?? findHook(hook).anchors).map((anchor) =>
            target
              ? undefined
              : `${guardedSelector(findHook(hook), anchor)} { ${declarations} }`
          )
      );
      const sheet = featureStylesheet(feature);
      const rules = sheet === "" ? [] : sheet.split("\n");

      expect(rules).toHaveLength(expected.length);

      expect(
        rules.filter((_rule, index) => expected[index] !== undefined)
      ).toStrictEqual(expected.filter((rule) => rule !== undefined));
    }
  });

  it("guards every hide with the shipped guard", () => {
    expect(guardedSelector(findHook("upgrade"), "x")).toBe(`x${HOOK_GUARD}`);
  });
});

describe(gmailStylesheets, () => {
  it("is every feature's stylesheet, by its name", () => {
    const sheets = gmailStylesheets();

    expect(Object.keys(sheets)).toStrictEqual([...GMAIL_FEATURES]);

    for (const feature of GMAIL_FEATURES) {
      expect(sheets[feature]).toBe(featureStylesheet(feature));
    }
  });
});
