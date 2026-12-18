import { CLIPPED_FRAME_NAME, CLIPPED_FRAME_SHOWN } from "./clipped-messages.ts";
import { cssString } from "./css-string.ts";
import { DARK } from "./gmail-dark.ts";
import {
  COMPOSE_SURFACE,
  DARK_PAINT,
  DARK_TEXT,
  HOLDER_GUARD,
  PANE_SURFACE,
  findHook,
  guardedSelector,
} from "./gmail-hooks.ts";
import { BODY, GMAIL_FEATURES } from "./gmail-views.ts";
import type { GmailFeature, HookName } from "./gmail-views.ts";
import { isSenderDomain, isSenderIconUrl } from "./sender-icons.ts";

/**
 * One rule of a feature's stylesheet: one per anchor of its hook, taking each
 * guarded match, or what `target` reaches from it.
 */
export interface FeatureRule {
  hook: HookName;
  /** The hook's anchors the rule takes, when not all of them. */
  only?: readonly string[];
  target?: (match: string, anchor: string) => string;
  declarations: string;
}

const hide = (hook: HookName): FeatureRule => ({
  hook,
  declarations: "display: none !important;",
});

/** Gmail's own line between messages, drawn above every one but the first. */
const SEPARATOR = (item: string) => (list: string) =>
  `${list} > ${item} > .Bk > .G2`;

const ITEM = '[role="listitem"]';

const paint = (
  hook: HookName,
  only: readonly string[] | undefined,
  declarations: Record<string, string>
): FeatureRule => ({
  hook,
  ...(only ? { only } : {}),
  declarations: Object.entries(declarations)
    .map(([property, value]) => `${property}: ${value} !important;`)
    .join(" "),
});

const TEXT = { color: DARK.text };
const SECONDARY = { color: DARK.secondary };
const LINK = { color: DARK.link };
const ICON = { fill: DARK.secondary };
// Gmail's light-theme sprites are a dark grey on clear, so inverted they
// are a light one.
const SPRITE = { filter: "invert(1)" };
const DIVIDER = { "border-color": DARK.divider };

/**
 * A card is opted in to Chromium's auto dark, which main turns on for the
 * page with its root opted out, so only mail and the editor's content are
 * darkened, in paint alone: nothing in the DOM or in what is sent changes.
 * Under it the card's text keeps Gmail's own colour for whatever inherits it.
 */
const CARD_SCHEME = {
  "color-scheme": "light",
  "background-color": DARK.card,
};

const CARD = {
  ...CARD_SCHEME,
  color: DARK.cardText,
  "border-radius": "8px",
};

/**
 * A body's card reaches past it on either side by two copies of itself
 * rather than padding, so mail keeps the width Gmail gives it; Gmail leaves
 * 8 px above a body, too little for a spread, so it grows downward instead.
 */
const BODY_CARD = {
  ...CARD,
  "padding-block": "12px",
  "box-shadow": `-12px 0 0 ${DARK.card}, 12px 0 0 ${DARK.card}`,
};

/** The rules each feature inserts while on, by the hooks they take. */
export const FEATURE_RULES: Record<GmailFeature, readonly FeatureRule[]> = {
  hideInboxFooter: [hide("footer")],
  hidePromoBanner: [hide("promo")],
  hideUpgradeButton: [hide("upgrade")],
  hideOutOfOfficeBanner: [hide("outOfOffice")],
  // Visual only: focus, Gmail's n and p and a screen reader keep the DOM's
  // order, oldest first. reading-flow would make Tab follow the screen, but
  // Chromium then skips every message, since each item has tabindex -1.
  reverseConversation: [
    {
      hook: "conversation",
      declarations:
        "display: flex !important; flex-direction: column-reverse !important;",
    },
    {
      hook: "conversation",
      target: SEPARATOR(ITEM),
      declarations:
        "border-top: 1px solid rgba(100, 121, 143, 0.12) !important;",
    },
    {
      hook: "conversation",
      target: SEPARATOR(`:nth-last-child(1 of ${ITEM})`),
      declarations: "border-top: none !important;",
    },
  ],
  // The block's own message part becomes a column it heads, so no node moves;
  // without a guarded block, the column keeps the DOM's order.
  moveAttachmentsToTop: [
    {
      hook: "attachments",
      target: (_block, anchor) => `:has(> ${anchor})${HOLDER_GUARD}`,
      declarations:
        "display: flex !important; flex-direction: column !important;",
    },
    {
      hook: "attachments",
      declarations:
        "order: -1 !important; padding-bottom: 16px !important; border-bottom: 1px dotted rgb(216, 216, 216) !important;",
    },
  ],
  showTrimmedContent: [
    { hook: "trimmed", declarations: "display: block !important;" },
    hide("trimmedToggle"),
  ],
  // The preload puts each frame just before the clipped body it stands for
  // and marks it once its message shows, which alone hides that body, the
  // notice with it; a frame that never shows hides nothing.
  loadClippedMessages: [
    {
      hook: "clipped",
      target: () =>
        `iframe[name^="${CLIPPED_FRAME_NAME}"][${CLIPPED_FRAME_SHOWN}] + ${BODY}`,
      declarations: "display: none !important;",
    },
  ],
  // Listeners in the preload, with nothing to insert: a click for each, and
  // keys for composing in a window.
  replyForwardInPopOut: [],
  openComposeInNewWindow: [],
  // Inserted only while Gmail itself is Dark. Inherited colour is set on the
  // surfaces above mail and set back to Gmail's own at each card.
  extendDarkTheme: [
    paint("darkPane", [...PANE_SURFACE.pane, ...PANE_SURFACE.bars], {
      "background-color": "transparent",
      ...TEXT,
    }),
    paint("darkPane", PANE_SURFACE.sendBar, {
      "background-color": DARK.surface,
    }),
    {
      ...paint("darkPane", PANE_SURFACE.sendBar, {
        "background-color": "transparent",
      }),
      target: (match) => `${match}::after`,
    },
    paint(
      "darkPane",
      [...PANE_SURFACE.stickyBar, ...PANE_SURFACE.belowSendBar],
      {
        "background-color": DARK.surface,
      }
    ),
    paint("darkSubject", DARK_TEXT.pane.subject, TEXT),
    paint("darkSender", DARK_TEXT.pane.sender, TEXT),
    paint("darkPaneText", DARK_TEXT.pane.secondary, SECONDARY),
    paint("darkPaneText", DARK_TEXT.pane.button, {
      ...TEXT,
      "border-color": DARK.outline,
    }),
    paint("darkPaneText", DARK_TEXT.pane.icon, ICON),
    paint("darkReply", undefined, {
      "background-color": "transparent",
      ...TEXT,
    }),
    paint("darkCompose", COMPOSE_SURFACE.window, {
      "background-color": DARK.surface,
      ...TEXT,
    }),
    paint("darkCompose", COMPOSE_SURFACE.header, {
      "background-color": DARK.raised,
    }),
    paint("darkCompose", COMPOSE_SURFACE.clear, {
      "background-color": "transparent",
      ...TEXT,
    }),
    paint("darkComposeText", DARK_TEXT.compose.primary, TEXT),
    paint("darkComposeText", DARK_TEXT.compose.secondary, SECONDARY),
    paint("darkComposeText", DARK_TEXT.compose.reply, SECONDARY),
    paint("darkComposePills", undefined, {
      "background-color": DARK.raised,
    }),
    paint("darkComposePaint", DARK_PAINT.compose.sprite, SPRITE),
    {
      ...paint("darkComposePaint", DARK_PAINT.compose.afterSprite, SPRITE),
      target: (match) => `${match}::after`,
    },
    paint("darkMessagePaint", DARK_PAINT.message.sprite, SPRITE),
    {
      ...paint("darkMessagePaint", DARK_PAINT.message.star, SPRITE),
      target: (match) => `${match}::before`,
    },
    {
      // Gmail's blue star reads 2.19:1 on the dark pane; this lifts it to
      // 3.5:1 and leaves a yellow one yellow, where an inversion would not.
      ...paint("darkMessagePaint", DARK_PAINT.message.starred, {
        filter: "brightness(1.4)",
      }),
      target: (match) => `${match}::before`,
    },
    {
      // Takes the sprite's white to the tile's `DARK.raised` exactly, 255 ×
      // 0.2 = 51, and its grey fold darker with it.
      ...paint("darkMessagePaint", DARK_PAINT.message.corner, {
        filter: "invert(0.8)",
      }),
      target: (match) => `${match}::after`,
    },
    paint("darkPaneEdge", undefined, { "box-shadow": "none" }),
    paint("darkAttachmentTile", undefined, {
      "background-color": DARK.raised,
    }),
    paint("darkAttachmentText", DARK_TEXT.attachment.name, TEXT),
    paint("darkAttachmentText", DARK_TEXT.attachment.size, SECONDARY),
    paint("darkAttachmentText", DARK_TEXT.attachment.frame, DIVIDER),
    {
      ...paint("darkAttachmentText", DARK_TEXT.attachment.frame, DIVIDER),
      target: (match) => `${match}::after`,
    },
    paint("darkAttachmentText", DARK_TEXT.attachment.bar, DIVIDER),
    paint("darkComposeText", DARK_TEXT.compose.divider, DIVIDER),
    paint("darkComposeText", DARK_TEXT.compose.icon, ICON),
    {
      ...paint("darkComposeText", DARK_TEXT.compose.hint, SECONDARY),
      target: (match) => `${match}::placeholder`,
    },
    paint("darkComposeText", DARK_TEXT.compose.font, SECONDARY),
    // After every icon's fill, which it takes back on a disabled button.
    paint("darkComposeText", DARK_TEXT.compose.disabled, {
      fill: DARK.disabled,
    }),
    paint("editorCard", undefined, CARD),
    paint("bodyCard", undefined, BODY_CARD),
    // A clipped body's frame, white of its own, shows the card it is in:
    // under auto dark its white would land on mail's own dark, not the
    // card's shade. Outside a card it stays white under its black text.
    {
      hook: "bodyCard",
      target: (match) => `${match} > iframe[name^="${CLIPPED_FRAME_NAME}"]`,
      declarations: "background-color: transparent !important;",
    },
    paint("darkMenu", undefined, {
      "background-color": DARK.surface,
      ...TEXT,
    }),
    paint("darkMenuText", DARK_TEXT.menu.primary, TEXT),
    paint("darkMenuText", DARK_TEXT.menu.secondary, SECONDARY),
    paint("darkMenuText", DARK_TEXT.menu.link, LINK),
    paint("darkMenuPaint", DARK_PAINT.menu.hover, {
      "background-color": DARK.hover,
    }),
    paint("darkMenuPaint", DARK_PAINT.menu.divider, DIVIDER),
    paint("darkMenuPaint", DARK_PAINT.menu.sprite, SPRITE),
    paint("darkDialog", undefined, {
      "background-color": DARK.surface,
      ...TEXT,
    }),
    paint("darkDialogText", DARK_TEXT.dialog.primary, TEXT),
    paint("darkDialogText", DARK_TEXT.dialog.link, LINK),
    // Each more specific than the link's, which they take over.
    paint("darkDialogText", DARK_TEXT.dialog.confirm, TEXT),
    paint("darkDialogText", DARK_TEXT.dialog.disabled, {
      "background-color": DARK.hover,
      color: DARK.disabled,
    }),
    paint("darkDialogText", DARK_TEXT.dialog.disabledLabel, {
      color: DARK.disabled,
    }),
  ],
  // Room for an icon before every row's first sender, so names line up
  // whether or not main has an icon for the domain; main's own stylesheet
  // draws each icon in it.
  showSenderIcons: [
    {
      ...paint("sender", undefined, {
        content: '""',
        display: "inline-block",
        width: "16px",
        height: "16px",
        "margin-inline-end": "8px",
        "vertical-align": "-3px",
        "background-position": "center",
        "background-size": "contain",
        "background-repeat": "no-repeat",
      }),
      target: (match) => `${match}::before`,
    },
  ],
};

/**
 * The stylesheet a feature inserts while on: one rule per anchor, since a
 * selector the engine cannot parse drops the whole rule it is in.
 */
export const featureStylesheet = (feature: GmailFeature) =>
  FEATURE_RULES[feature]
    .flatMap(({ hook: name, only, target, declarations }) => {
      const hook = findHook(name);

      return (only ?? hook.anchors).map((anchor) => {
        const match = guardedSelector(hook, anchor);

        return `${target ? target(match, anchor) : match} { ${declarations} }`;
      });
    })
    .join("\n");

/** Every feature's stylesheet, which main builds once and sends to each page. */
export const gmailStylesheets = (): Record<GmailFeature, string> =>
  Object.fromEntries(
    GMAIL_FEATURES.map((feature) => [feature, featureStylesheet(feature)])
  ) as Record<GmailFeature, string>;

/**
 * What main inserts into each document of a page it turns Chromium's auto
 * dark on for, so that nothing of Gmail's own page is darkened and only what
 * the layer opts in is.
 */
export const AUTO_DARK_ROOT = ":root { color-scheme: only light !important; }";

/**
 * The same for a tab, whose Gmail is Dark: its loader, a child of the body
 * that Gmail's own rule paints white until the page is drawn, takes Gmail
 * Dark's page and text, so a reload does not flash white; its hint, which
 * Gmail's rule paints black, and the hint's link take the same text and link.
 * Main inserts it as each document commits, before the layer can.
 */
export const AUTO_DARK_TAB = `${AUTO_DARK_ROOT}
body > #loading { background-color: rgb(17, 17, 17) !important; color: ${DARK.text} !important; }
body > #loading * { color: ${DARK.text} !important; }
body > #loading a { color: ${DARK.link} !important; }`;

/**
 * The same for a window Gmail's tab opens on Gmail's origin, a pop-out or
 * Meru's own compose window, where no layer runs: a body's and the editor's
 * cards opted in by main's sheet itself, on the card's shade.
 */
export const popOutAutoDarkStylesheet = () =>
  [
    AUTO_DARK_ROOT,
    ...(["bodyCard", "editorCard"] as const).flatMap((name) => {
      const hook = findHook(name);

      return hook.anchors.map(
        (anchor) =>
          `${guardedSelector(hook, anchor)} { ${paint(name, undefined, CARD_SCHEME).declarations} }`
      );
    }),
  ].join("\n");

/**
 * The stylesheet that draws each domain's icon before the first sender of
 * every row of Gmail's list from that domain, in the room the feature's own
 * rule keeps. A domain or an icon that is not as main writes them is left
 * out, and the domain is a CSS string, so nothing can end the selector.
 */
export const senderIconsStylesheet = (icons: ReadonlyMap<string, string>) => {
  const hook = findHook("sender");
  const rules: string[] = [];

  for (const [domain, url] of icons) {
    if (!isSenderDomain(domain) || !isSenderIconUrl(url)) {
      continue;
    }

    for (const anchor of hook.anchors) {
      rules.push(
        `${guardedSelector(hook, anchor)}[email$=${cssString(`@${domain}`)} i]::before { background-image: url("${url}") !important; }`
      );
    }
  }

  return rules.join("\n");
};
