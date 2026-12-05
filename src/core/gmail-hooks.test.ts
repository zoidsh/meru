import { describe, expect, it } from "vitest";

import {
  GMAIL_FEATURES,
  HOOKS,
  HOOK_NAMES,
  VIEW_ANCHORS,
  decideHook,
  detectViews,
  findHook,
  gmailFeatures,
  guardedSelector,
  labelAnchors,
  witnessSelector,
} from "./gmail-hooks.ts";
import { SETTINGS } from "./settings.ts";

/** Every selector the page is read by, as the rules and the check use it. */
const everySelector = [
  ...HOOKS.flatMap((hook) => [
    ...hook.anchors.map((anchor) => guardedSelector(hook, anchor)),
    ...(hook.witness === undefined
      ? []
      : [witnessSelector(hook, hook.witness)]),
  ]),
  ...Object.values(VIEW_ANCHORS),
];

describe("the registry", () => {
  it("names each hook once", () => {
    expect(HOOKS.map((hook) => hook.name)).toStrictEqual([...HOOK_NAMES]);
  });

  it("reads nothing Gmail translates", () => {
    for (const selector of everySelector) {
      expect(selector).not.toMatch(
        /aria-label|aria-description|aria-roledescription|aria-valuetext|data-tooltip|data-name|\[title|\balt\b|placeholder|:contains/u
      );
    }
  });

  it("lets a label's anchors read only its name, in title, data-name and data-label-name, and nothing else Gmail translates", () => {
    const anchors = labelAnchors('"NAME"').map(({ anchor }) => anchor);

    for (const anchor of anchors) {
      const rest = anchor.replaceAll(
        /\[(?:title|data-name|data-label-name)="NAME"\]/gu,
        "[]"
      );

      expect(rest).not.toContain("NAME");
      expect(rest).not.toMatch(
        /aria-label|aria-description|aria-roledescription|aria-valuetext|data-tooltip|data-name|\[title|\balt\b|placeholder|:contains/u
      );
      expect(rest.replaceAll(/\([^()]*\)/gu, "()")).not.toContain(",");
    }

    expect(anchors.join(" ").match(/NAME/gu)).toHaveLength(anchors.length);
  });

  it("makes each anchor one selector, so the guard applies to all of it", () => {
    for (const hook of HOOKS) {
      for (const anchor of hook.anchors) {
        // A comma inside :has(...) is part of one selector; one outside it
        // would start a second.
        expect(anchor.replaceAll(/\([^()]*\)/gu, "()")).not.toContain(",");
      }
    }
  });

  it("switches each feature by a boolean setting, each off until the person turns it on", () => {
    expect(
      Object.fromEntries(
        GMAIL_FEATURES.map((feature) => [feature, SETTINGS[feature].default])
      )
    ).toStrictEqual({
      hideInboxFooter: false,
      hidePromoBanner: false,
      hideUpgradeButton: false,
      reverseConversation: false,
      moveAttachmentsToTop: false,
      showTrimmedContent: false,
      extendDarkTheme: false,
      showSenderIcons: false,
      loadClippedMessages: false,
      replyForwardInPopOut: false,
    });
  });
});

describe(gmailFeatures, () => {
  it("is each setting, one for one", () => {
    expect(
      gmailFeatures((feature) => feature !== "hidePromoBanner")
    ).toStrictEqual({
      hideInboxFooter: true,
      hidePromoBanner: false,
      hideUpgradeButton: true,
      reverseConversation: true,
      moveAttachmentsToTop: true,
      showTrimmedContent: true,
      extendDarkTheme: true,
      showSenderIcons: true,
      loadClippedMessages: true,
      replyForwardInPopOut: true,
    });
  });
});

describe(decideHook, () => {
  const refresh = findHook("refresh");
  const footer = findHook("footer");
  const promo = findHook("promo");

  it("is matched when an anchor matches and no witness shows outside it", () => {
    expect(decideHook(refresh, ["list"], true, "none")).toBe("matched");
    expect(decideHook(footer, ["list"], true, "covered")).toBe("matched");
  });

  it("is broken when the witness shows outside every match, matched or not", () => {
    expect(decideHook(footer, ["list"], true, "uncovered")).toBe("broken");
    expect(decideHook(footer, ["list"], false, "uncovered")).toBe("broken");
  });

  it("is broken when nothing matches in a view that always has it", () => {
    expect(decideHook(refresh, ["list", "thread"], false, "none")).toBe(
      "broken"
    );
  });

  it("is only absent where nothing says it should be there", () => {
    expect(decideHook(refresh, [], false, "none")).toBe("absent");
    expect(decideHook(refresh, ["thread"], false, "none")).toBe("absent");
    expect(decideHook(footer, ["list"], false, "none")).toBe("absent");
    expect(decideHook(promo, ["list"], false, "none")).toBe("absent");
  });
});

describe(detectViews, () => {
  it("lists every view the anchors found, and settings by the hash", () => {
    expect(
      detectViews({ list: true, thread: true, compose: false }, "#inbox/abc")
    ).toStrictEqual(["list", "thread"]);
    expect(
      detectViews(
        { list: false, thread: false, compose: true },
        "#settings/general"
      )
    ).toStrictEqual(["compose", "settings"]);
    expect(
      detectViews({ list: false, thread: false, compose: false }, "")
    ).toStrictEqual([]);
  });
});
