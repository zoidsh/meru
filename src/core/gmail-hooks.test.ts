import { parseHTML } from "linkedom";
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
import type { HookName } from "./gmail-views.ts";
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
      hideOutOfOfficeBanner: false,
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

// Gmail's own markup for each part the dark theme's newer anchors take, as
// the live look read it.
const PANE_EDGE = '<div class="iY"><div class="btDi4d"></div></div>';
const TILE = `<div class="iY"><div data-message-id="m"><div class="hq gt"><span class="aZo"><a class="aQy"><div class="aSG"></div><div class="aSI"></div><div class="aVY"><div class="aZm"></div></div><div class="aYy"><span class="aV3">file.pdf</span><div class="aYp">12 KB</div></div></a></span></div></div></div>`;
const STAR = `<div class="iY"><div data-message-id="m"><div role="checkbox" aria-checked="false"><span class="T-KT"></span></div><div role="checkbox" aria-checked="true"><span class="T-KT"></span></div></div></div>`;
const LABEL_DIALOG = `<div role="alertdialog"><button class="mUIrbf-I" data-mdc-dialog-action="ok" disabled><span class="mUIrbf-anl">Create</span></button></div>`;
/** Gmail's compose dialog as it is maximised, out of its dock. */
const MAXIMISED = `<div class="nH Hd" role="dialog">
  <div class="l m"><h2 class="a3E"><div class="a3I">New Message</div><span>x</span></h2></div>
  <div class="aaZ"><div data-compose-id="c">
    <div class="aGb"><label class="gO">To</label><span class="aB">Cc</span><input class="agP"><input class="aoT"></div>
    <div class="az2"><div class="J-JN-M-I-Jm"><span>From</span></div><div class="J-JN-M-I-JG"></div></div>
    <div class="qz"><table><tr><td class="Ap"><div g_editable="true" contenteditable="true"></div></td></tr></table><div class="et"><div class="ajR" role="button"><img class="ajT"></div></div></div>
    <div class="aX"><div class="J-Z" role="toolbar"><div class="J-Z-M-I-Jm" role="option">Sans Serif</div><div class="aaA"></div><div class="J-Z-M-I-JG"></div></div></div>
    <div class="Bswxkd"><button><svg class="aoH"></svg></button><button disabled><svg class="aoH"></svg></button></div>
    <div class="aDj"><table><tr class="btC"><td><div class="aaA"></div><div class="og"></div><div class="J-JN-M-I-JG"></div></td></tr></table></div>
    <div class="aoD"></div>
  </div></div>
</div>`;

const MAXIMISED_HOOKS: readonly HookName[] = [
  "darkCompose",
  "darkComposePills",
  "darkComposeText",
  "darkComposePaint",
];

/** Each anchor this layer's leftovers added, in the markup it takes. */
const NEW_ANCHORS = [
  ...findHook("darkPaneEdge").anchors.map(
    (anchor) => ["darkPaneEdge", anchor, PANE_EDGE] as const
  ),
  ...(["darkAttachmentTile", "darkAttachmentText"] as const).flatMap((name) =>
    findHook(name).anchors.map((anchor) => [name, anchor, TILE] as const)
  ),
  ...findHook("darkMessagePaint")
    .anchors.filter((anchor) => anchor.includes(".T-KT"))
    .map((anchor) => ["darkMessagePaint", anchor, STAR] as const),
  ...findHook("darkMessagePaint")
    .anchors.filter((anchor) => anchor.includes(".aSI"))
    .map((anchor) => ["darkMessagePaint", anchor, TILE] as const),
  ...findHook("darkDialogText")
    .anchors.filter(
      (anchor) =>
        anchor.includes("button.mUIrbf-I") ||
        anchor.includes("data-mdc-dialog-action")
    )
    .map((anchor) => ["darkDialogText", anchor, LABEL_DIALOG] as const),
  ...MAXIMISED_HOOKS.flatMap((name) =>
    findHook(name)
      .anchors.filter((anchor) => anchor.includes('.Hd[role="dialog"]'))
      .map((anchor) => [name, anchor, MAXIMISED] as const)
  ),
];

/** The same markup as a sender writes it in mail, with nothing only Gmail sets. */
const asMail = (html: string) =>
  html.replaceAll(
    /data-(?:message|compose)-id="[^"]*"|g_editable="true"|contenteditable="true"/gu,
    ""
  );

/** Where a copy of Gmail's markup is a person's mail or writing. */
const IN_MAIL: Record<string, (html: string) => string> = {
  "a message's body": (html) =>
    `<div data-message-id="mail"><div class="a3s">${asMail(html)}</div></div>`,
  "a draft's editor": (html) =>
    `<div data-compose-id="draft"><div contenteditable="true">${asMail(html)}</div></div>`,
};

/** A document as linkedom parses it, with no DOM types in core. */
type Parsed = ReturnType<typeof parseHTML>["document"];

/** An element of one, as a selector finds it. */
type Found = ReturnType<Parsed["querySelectorAll"]>[number];

/** What a match may be made into, so the guard must refuse it. */
const BECOMING: Record<string, (element: Found) => void> = {
  "a message": (element) => {
    element.toggleAttribute("data-message-id", true);
  },
  "a body": (element) => {
    element.classList.add("a3s");
  },
  "an editor": (element) => {
    element.setAttribute("contenteditable", "true");
  },
};

/**
 * What a match may hold, which only the scopes that paint over what they
 * hold refuse: a surface, ink and a popup set colours that the card at each
 * body and editor sets back, and never test what they hold.
 */
const HOLDING: Record<string, string> = {
  "a message": '<div data-message-id="x"></div>',
  "a body": '<div class="a3s"></div>',
  "an editor": '<div contenteditable="true"></div>',
};

const TESTS_HOLDING = new Set(["message", "leaf"]);

/** What `anchor` takes of `root` alone, and through its hook's guard. */
const select = (root: Parsed, name: HookName, anchor: string) => ({
  unguarded: [...root.querySelectorAll(anchor)],
  guarded: [...root.querySelectorAll(guardedSelector(findHook(name), anchor))],
});

const takes = (name: HookName, anchor: string, html: string) => {
  const { document } = parseHTML(`<html><body>${html}</body></html>`);

  return { document, ...select(document, name, anchor) };
};

describe("the dark theme's leftovers' anchors", () => {
  it.each(NEW_ANCHORS)(
    "%s takes %s in Gmail's own markup",
    (name, anchor, html) => {
      expect(takes(name, anchor, html).guarded).not.toHaveLength(0);
    }
  );

  it.each(
    NEW_ANCHORS.flatMap(([name, anchor, html]) =>
      Object.entries(IN_MAIL).map(
        ([where, wrap]) => [name, anchor, where, wrap(html)] as const
      )
    )
  )("%s refuses %s in %s", (name, anchor, _where, html) => {
    const { unguarded, guarded } = takes(name, anchor, html);

    expect([unguarded.length > 0, guarded]).toStrictEqual([true, []]);
  });

  it.each(
    NEW_ANCHORS.flatMap(([name, anchor, html]) =>
      Object.keys(BECOMING).map((what) => [name, anchor, what, html] as const)
    )
  )("%s refuses %s when the match is itself %s", (name, anchor, what, html) => {
    const {
      document,
      guarded: [match],
    } = takes(name, anchor, html);

    if (!match) {
      throw new Error("The anchor takes nothing in Gmail's own markup");
    }

    BECOMING[what]?.(match);

    const after = select(document, name, anchor);

    expect([
      after.unguarded.includes(match),
      after.guarded.includes(match),
    ]).toStrictEqual([true, false]);
  });

  it.each(
    NEW_ANCHORS.filter(([name]) =>
      TESTS_HOLDING.has(findHook(name).scope)
    ).flatMap(([name, anchor, html]) =>
      Object.keys(HOLDING).map((what) => [name, anchor, what, html] as const)
    )
  )("%s refuses %s when the match holds %s", (name, anchor, what, html) => {
    const {
      document,
      guarded: [match],
    } = takes(name, anchor, html);

    if (!match) {
      throw new Error("The anchor takes nothing in Gmail's own markup");
    }

    match.insertAdjacentHTML("beforeend", HOLDING[what] ?? "");

    const after = select(document, name, anchor);

    expect([
      after.unguarded.includes(match),
      after.guarded.includes(match),
    ]).toStrictEqual([true, false]);
  });
});
