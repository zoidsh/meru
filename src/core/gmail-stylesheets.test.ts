import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";

import { CLIPPED_FRAME_NAME } from "./clipped-messages.ts";
import { HOOK_GUARD, findHook, guardedSelector } from "./gmail-hooks.ts";
import {
  FEATURE_RULES,
  featureStylesheet,
  gmailStylesheets,
  senderIconsStylesheet,
} from "./gmail-stylesheets.ts";
import { GMAIL_FEATURES } from "./gmail-views.ts";
import type { HookName } from "./gmail-views.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const GIF = "data:image/gif;base64,R0lGODlh";

/** Gmail's list as its live page draws a row's senders, cut to what the hook reads. */
const row = (id: string, ...addresses: string[]) =>
  `<tr role="row" id="${id}"><td><div class="yW">${addresses
    .map(
      (address) =>
        `<span class="bA4"><span class="yP" email="${address}">Name</span></span>`
    )
    .join(", ")}<span class="bx0">3</span></div></td></tr>`;

/**
 * A row whose senders share one `.bA4`, as Gmail also draws them, a span with
 * no address between each.
 */
const sharedRow = (id: string, ...addresses: string[]) =>
  `<tr role="row" id="${id}"><td><div class="yW"><span class="bA4">${addresses
    .map((address) => `<span class="yP" email="${address}">Name</span>`)
    .join('<span class="yP">, </span>')}</span></div></td></tr>`;

const list = (...rows: string[]) =>
  parseHTML(
    `<html><body><div gh="tl"><table><tbody>${rows.join("")}</tbody></table></div></body></html>`
  ).document;

/** The rows whose icon a stylesheet's rule draws, by the sender each rule takes. */
const drawn = (
  document: ReturnType<typeof parseHTML>["document"],
  stylesheet: string
) =>
  stylesheet
    .split("\n")
    .filter((rule) => rule !== "")
    .flatMap((rule) => {
      const selector = rule.slice(0, rule.indexOf("::before {"));

      return [...document.querySelectorAll(selector)].map(
        (sender) => sender.closest("tr")?.id
      );
    });

/** The declarations of each dark rule on `anchor` of hook `name`, through its guard, `pseudo` after it. */
const darkRules = (name: HookName, anchor: string, pseudo = "") => {
  const selector = `${guardedSelector(findHook(name), anchor)}${pseudo} { `;

  return featureStylesheet("extendDarkTheme")
    .split("\n")
    .filter((rule) => rule.startsWith(selector))
    .map((rule) => rule.slice(selector.length, -2));
};

describe("the feature rules", () => {
  it("name hooks the registry holds, with anchors of theirs", () => {
    // Docking a reply and composing in a window are listeners, with no
    // stylesheet.
    expect(
      GMAIL_FEATURES.filter((feature) => FEATURE_RULES[feature].length === 0)
    ).toStrictEqual(["replyForwardInPopOut", "openComposeInNewWindow"]);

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
  hideOutOfOfficeBanner: String.raw`#\:7:has(div#\:k):not([gh="tl"], [data-legacy-thread-id], [data-message-id], [data-compose-id], [role="main"], [role="navigation"], input, textarea, [contenteditable], :has([gh="tl"], [data-legacy-thread-id], [data-message-id], [data-compose-id], [role="main"], [role="navigation"], input, textarea, [contenteditable]), [data-message-id] *, [data-compose-id] *, [contenteditable] *) { display: none !important; }`,
};

describe(featureStylesheet, () => {
  it("leaves each hide's stylesheet as shipped, byte for byte", () => {
    for (const [feature, stylesheet] of Object.entries(SHIPPED_HIDES)) {
      expect(featureStylesheet(feature as keyof typeof SHIPPED_HIDES)).toBe(
        stylesheet
      );
    }
  });

  // Web Crypto rather than `node:crypto`, since core is also checked without Node's types.
  it("leaves the dark theme's stylesheet as shipped, byte for byte", async () => {
    const sheet = featureStylesheet("extendDarkTheme");
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(sheet)
    );
    const hex = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0")
    ).join("");

    expect([hex, sheet.length]).toStrictEqual([
      "d8bd448fe109be9ee8e3f49fb1a150a22c47301c89e0545dd66df34e781a963b",
      19_743,
    ]);
  });

  it("draws a dialog's disabled button as Gmail Dark's, and its confirming button's label in the layer's text rather than the link colour, each over the link rule", () => {
    const dialog = '[role="alertdialog"]';

    expect(
      darkRules("darkDialogText", `${dialog} button.mUIrbf-I:disabled`)
    ).toStrictEqual([
      "background-color: rgba(255, 255, 255, 0.08) !important; color: rgba(255, 255, 255, 0.38) !important;",
    ]);
    expect(
      darkRules(
        "darkDialogText",
        `${dialog} button.mUIrbf-I:disabled .mUIrbf-anl`
      )
    ).toStrictEqual(["color: rgba(255, 255, 255, 0.38) !important;"]);
    expect(
      darkRules(
        "darkDialogText",
        `${dialog} [data-mdc-dialog-action="ok"] .mUIrbf-anl`
      )
    ).toStrictEqual(["color: rgba(255, 255, 255, 0.87) !important;"]);
  });

  it("clears a clipped message's frame inside its body's card alone, so the card shows through it and a frame outside one stays white", () => {
    expect(
      darkRules(
        "bodyCard",
        findHook("bodyCard").anchors[0] ?? "",
        ` > iframe[name^="${CLIPPED_FRAME_NAME}"]`
      )
    ).toStrictEqual(["background-color: transparent !important;"]);
  });

  it("gives the Subject field's hint the layer's secondary text, in the docked and the maximised compose", () => {
    expect(
      darkRules(
        "darkComposeText",
        ':is(.AD, .Hd[role="dialog"]) input.aoT',
        "::placeholder"
      )
    ).toStrictEqual(["color: rgba(255, 255, 255, 0.7) !important;"]);
  });

  it("inverts an unstarred message header's star outline and lightens a starred one in whatever colour was picked", () => {
    expect(findHook("darkMessagePaint").scope).toBe("message");
    expect(
      darkRules(
        "darkMessagePaint",
        '.iY [role="checkbox"][aria-checked="false"] > .T-KT',
        "::before"
      )
    ).toStrictEqual(["filter: invert(1) !important;"]);
    expect(
      darkRules(
        "darkMessagePaint",
        '.iY [role="checkbox"][aria-checked="true"] > .T-KT',
        "::before"
      )
    ).toStrictEqual(["filter: brightness(1.4) !important;"]);
  });

  it("darkens an attachment tile's folded corner to the tile's own grey, through the message's guard", () => {
    expect(
      darkRules("darkMessagePaint", ".hq.gt .aZo .aSI", "::after")
    ).toStrictEqual(["filter: invert(0.8) !important;"]);
  });

  it("clears the light shadow along the sticky reply bar's top, through the leaf's guard", () => {
    expect(findHook("darkPaneEdge").scope).toBe("leaf");
    expect(darkRules("darkPaneEdge", ".iY .btDi4d")).toStrictEqual([
      "box-shadow: none !important;",
    ]);
  });

  it("raises an attachment's tile from Gmail's part of a message, its name and size in the layer's text, its frame a divider", () => {
    expect(findHook("darkAttachmentTile").scope).toBe("message");
    expect(findHook("darkAttachmentText").scope).toBe("ink");

    for (const part of [".aQy", ".aSG", ".aYy"]) {
      expect(
        darkRules("darkAttachmentTile", `.hq.gt .aZo ${part}`)
      ).toStrictEqual(["background-color: rgb(51, 51, 51) !important;"]);
    }

    expect(darkRules("darkAttachmentText", ".hq.gt .aZo .aV3")).toStrictEqual([
      "color: rgba(255, 255, 255, 0.87) !important;",
    ]);
    expect(darkRules("darkAttachmentText", ".hq.gt .aZo .aYp")).toStrictEqual([
      "color: rgba(255, 255, 255, 0.7) !important;",
    ]);

    for (const part of [".aVY", ".aZm"]) {
      for (const pseudo of ["", "::after"]) {
        expect(
          darkRules("darkAttachmentText", `.hq.gt .aZo ${part}`, pseudo)
        ).toStrictEqual([
          "border-color: rgba(255, 255, 255, 0.12) !important;",
        ]);
      }
    }

    expect(darkRules("darkAttachmentText", ".hq.gt .aZo .aYy")).toStrictEqual([
      "border-color: rgba(255, 255, 255, 0.12) !important;",
    ]);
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

describe(senderIconsStylesheet, () => {
  it("draws a domain's icon before the first sender of each of its rows alone, its domain's case aside", () => {
    const document = list(
      row("a1", "ada@example.com"),
      row("a2", "GRACE@EXAMPLE.COM", "linus@other.example"),
      row("b", "linus@other.example", "ada@example.com"),
      row("c", "ada@sub.example.com"),
      row("d", "ada@notexample.com"),
      sharedRow("e", "linus@other.example", "ada@example.com")
    );
    const stylesheet = senderIconsStylesheet(
      new Map([
        ["example.com", PNG],
        ["other.example", GIF],
      ])
    );

    expect(drawn(document, stylesheet)).toStrictEqual(["a1", "a2", "b", "e"]);
    expect(stylesheet).toContain(`url("${PNG}")`);
    expect(stylesheet).toContain(`url("${GIF}")`);
  });

  it("is empty for no icon, and leaves out a hostile domain or icon whole", () => {
    expect(senderIconsStylesheet(new Map())).toBe("");
    expect(
      senderIconsStylesheet(
        new Map([
          ['example.com"] *, body', PNG],
          ["example.com) } body { color: red } x(", PNG],
          ["example.org", 'data:image/png;base64,AA") } body { color: red'],
          ["example.org", "data:image/svg+xml;base64,PHN2Zz4="],
        ])
      )
    ).toBe("");
  });

  it("selects through the hook's guard, outside Gmail's list nothing", () => {
    const outside = parseHTML(
      `<html><body><table>${row("x", "ada@example.com")}</table></body></html>`
    ).document;

    expect(
      drawn(outside, senderIconsStylesheet(new Map([["example.com", PNG]])))
    ).toStrictEqual([]);
  });

  it("is one rule per domain, each on the hook's guarded anchor", () => {
    const [anchor] = findHook("sender").anchors;
    const stylesheet = senderIconsStylesheet(new Map([["example.com", PNG]]));

    expect(stylesheet).toBe(
      `${guardedSelector(findHook("sender"), anchor ?? "")}[email$="\\40 example.com" i]::before { background-image: url("${PNG}") !important; }`
    );
  });
});

describe("the feature's own rule", () => {
  it("keeps room before every row's first sender, whether or not it has an icon", () => {
    const document = list(
      row("a", "ada@example.com"),
      row("b", "linus@other.example", "ada@example.com"),
      sharedRow("c", "linus@other.example", "ada@example.com"),
      // A row that is only a draft: Gmail's label, with no address.
      `<tr role="row" id="d"><td><div class="yW"><span class="bA4"><span class="yP boq">Draft</span></span></div></td></tr>`
    );

    expect(drawn(document, featureStylesheet("showSenderIcons"))).toStrictEqual(
      ["a", "b", "c", "d"]
    );
  });
});
