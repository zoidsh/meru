import { describe, expect, it } from "vitest";

import {
  HOOKS,
  findHook,
  guardedSelector,
  labelAnchors,
  pageHooks,
  witnessSelector,
} from "./gmail-hooks.ts";
import {
  GMAIL_FEATURES,
  GMAIL_VIEWS,
  HOOK_NAMES,
  VIEW_ANCHORS,
  decideHook,
} from "./gmail-views.ts";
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
      openComposeInNewWindow: false,
    });
  });
});

describe("the Compose button's hook", () => {
  const hook = findHook("composeButton");

  it("reads Gmail's own name for the button, in its chrome, with no witness", () => {
    expect(hook).toStrictEqual({
      name: "composeButton",
      scope: "chrome",
      anchors: ['[gh="cm"]'],
      requiredIn: ["list", "thread", "compose", "settings"],
    });
  });

  it("is broken wherever it is missing, since every view of Gmail's page has the button", () => {
    expect(
      GMAIL_VIEWS.map((view) =>
        decideHook(hook.requiredIn, [view], false, "none")
      )
    ).toStrictEqual(GMAIL_VIEWS.map(() => "broken"));
  });
});

describe("the unread count's hook", () => {
  const hook = findHook("unreadCount");

  it("reads Gmail's count beside Inbox, required nowhere and with no witness", () => {
    expect(hook).toStrictEqual({
      name: "unreadCount",
      scope: "chrome",
      anchors: ['div:has(> span > a[href*="#inbox"]) .bsU'],
      requiredIn: [],
    });
  });

  it("is never broken, in any view, matched or not", () => {
    const statuses = GMAIL_VIEWS.flatMap((view) =>
      [true, false].map((matched) =>
        decideHook(hook.requiredIn, [view], matched, "none")
      )
    );

    expect(new Set(statuses)).toStrictEqual(new Set(["matched", "absent"]));
  });
});

describe(pageHooks, () => {
  it("is each hook in the registry's order, its anchors and witness through its guard", () => {
    expect(pageHooks()).toStrictEqual(
      HOOKS.map((hook) => ({
        name: hook.name,
        selectors: hook.anchors.map((anchor) => guardedSelector(hook, anchor)),
        ...(hook.witness === undefined
          ? {}
          : { witness: witnessSelector(hook, hook.witness) }),
        requiredIn: hook.requiredIn,
      }))
    );
    expect(pageHooks().map((hook) => hook.name)).toStrictEqual([...HOOK_NAMES]);
  });

  it("leaves the witness out of a hook that has none, as a message keeps it", () => {
    const promo = pageHooks().find((hook) => hook.name === "promo");

    expect(promo).toBeDefined();
    expect(Object.hasOwn(promo ?? {}, "witness")).toBeFalsy();
  });
});
