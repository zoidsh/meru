import { describe, expect, it } from "vitest";

import { findHook } from "./gmail-hooks.ts";
import { decideHook, detectViews, gmailFeatures } from "./gmail-views.ts";

describe(gmailFeatures, () => {
  it("is each setting, one for one", () => {
    expect(
      gmailFeatures((feature) => feature !== "hidePromoBanner")
    ).toStrictEqual({
      hideInboxFooter: true,
      hidePromoBanner: false,
      hideUpgradeButton: true,
      hideOutOfOfficeBanner: true,
      reverseConversation: true,
      moveAttachmentsToTop: true,
      showTrimmedContent: true,
      extendDarkTheme: true,
      showSenderIcons: true,
      loadClippedMessages: true,
      replyForwardInPopOut: true,
      openComposeInNewWindow: true,
    });
  });
});

describe(decideHook, () => {
  const refresh = findHook("refresh").requiredIn;
  const footer = findHook("footer").requiredIn;
  const promo = findHook("promo").requiredIn;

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
