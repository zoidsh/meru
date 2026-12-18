import { BODY, MESSAGE } from "./gmail-views.ts";
import type { GmailView, HookName, PageHook } from "./gmail-views.ts";
import { INBOX_ROW } from "./unread-count.ts";

/**
 * Where in Gmail's page a hook's part lives, which decides what its guard
 * keeps it from: Gmail's chrome, Gmail's own part of a message around its
 * body, what Gmail inserts into a body, or the list of a thread's messages.
 * The dark theme recolours rather than hides: a surface may hold mail, ink
 * is a colour that a card sets back, a leaf paints over what it holds and so
 * never holds or sits in mail, a card holds a body or the editor, and a popup
 * is a menu or dialog of Gmail's own, or its text, never one in a message.
 * A list hook is a part of a row of Gmail's list of mail.
 */
export type HookScope =
  | "chrome"
  | "message"
  | "body"
  | "conversation"
  | "surface"
  | "ink"
  | "leaf"
  | "card"
  | "popup"
  | "list";

/**
 * One hook into Gmail's page. Every anchor applies, the most stable first;
 * each is one complex selector, so a bad one cannot void the others, and none
 * reads anything Gmail translates.
 */
export interface Hook {
  name: HookName;
  scope: HookScope;
  anchors: readonly string[];
  /** Where a page with no match is broken; elsewhere it is only absent. */
  requiredIn: readonly GmailView[];
  /**
   * What says the hook's content is on the page: a visible witness that no
   * match contains, or is contained by, makes the hook broken.
   */
  witness?: string;
}

const POLICY_LINK = 'a[href*="/gmail/about/policy/"]';

const STORAGE_LINK = 'a[href*="/settings/storage"]';

/** A draft's text as its writer types it, which Gmail sends as written. */
const EDITOR = "[contenteditable]";

/**
 * Gmail's compose window, apart from a reply inline in a thread: docked in
 * `.AD`, or maximised, when Gmail moves its dialog out of `.AD`.
 */
const COMPOSE_WINDOW = ':is(.AD, .Hd[role="dialog"])';

/** The conversation pane, whose white is Gmail's literal, not a variable. */
const PANE = ".iY";

const MENU = '[role="menu"]';

const DIALOG = '[role="alertdialog"]';

/** An attachment's tile, in Gmail's own part of a message. */
const TILE = ".hq.gt .aZo";

/** Each of a surface's parts, as one anchor apiece. */
const parts = (surface: string, names: readonly string[]) =>
  names.map((name) => `${surface} ${name}`);

/** The dark theme's text in each surface, by what Gmail draws it as. */
export const DARK_TEXT = {
  pane: {
    subject: parts(PANE, [".hP"]),
    sender: parts(PANE, [".gD"]),
    secondary: parts(PANE, [
      ".go",
      ".g3",
      ".hb",
      ".g2",
      ".aVW",
      // A collapsed message's snippet.
      ".g6",
      // The AI overview's line below its card and its link.
      ".lnBNA",
      ".R6DxZc",
      // A text button's label, such as Add to Drive.
      ".mUIrbf-anl",
    ]),
    button: parts(PANE, [".ams"]),
    icon: parts(PANE, ["svg.aoH"]),
  },
  attachment: {
    name: parts(TILE, [".aV3"]),
    // The file's size, under its name while the tile is hovered.
    size: parts(TILE, [".aYp"]),
    // Its 1 px frame, a border of each and of the second's `::after`.
    frame: parts(TILE, [".aVY", ".aZm"]),
    // The top border of its name bar, under a thumbnail.
    bar: parts(TILE, [".aYy"]),
  },
  compose: {
    primary: parts(COMPOSE_WINDOW, [
      ".a3I",
      ".a3E span",
      ".az2 .J-JN-M-I-Jm span",
    ]),
    secondary: parts(COMPOSE_WINDOW, [".gO", ".aB"]),
    divider: parts(COMPOSE_WINDOW, [".aoD"]),
    icon: parts(COMPOSE_WINDOW, ["svg.aoH"]),
    // The Subject field, whose hint Gmail draws at 3.08:1 on the dark window.
    hint: parts(COMPOSE_WINDOW, ["input.aoT"]),
    // The reply's header: its type button and the line of its recipients.
    reply: parts(PANE, ["table.IG .J-JN-M-I.Un", "table.IG .oL.aDm"]),
    font: [COMPOSE_WINDOW, PANE].flatMap((surface) =>
      parts(surface, ['.aX .J-Z .J-Z-M-I-Jm[role="option"]'])
    ),
    // Gmail fills an icon alike whatever its button's state.
    disabled: [COMPOSE_WINDOW, PANE].flatMap((surface) =>
      parts(surface, ["button:disabled svg.aoH"])
    ),
  },
  menu: {
    primary: parts(MENU, [".J-N-Jz", ".VO", ".a21", ".Q2", ".ST"]),
    secondary: parts(MENU, [".asd", ".OG", ".Q5 > div"]),
    link: parts(MENU, [".Tj", ".OD"]),
  },
  dialog: {
    primary: parts(DIALOG, [".uW2Fw-bHp", "label", "input"]),
    // A text button's label, such as Cancel.
    link: parts(DIALOG, [".mUIrbf-anl"]),
    // The confirming button's label, which Gmail fills blue once enabled,
    // where the link colour reads too faint.
    confirm: parts(DIALOG, ['[data-mdc-dialog-action="ok"] .mUIrbf-anl']),
    // A disabled button, which Gmail draws as a light pill, and its label.
    disabled: parts(DIALOG, ["button.mUIrbf-I:disabled"]),
    disabledLabel: parts(DIALOG, ["button.mUIrbf-I:disabled .mUIrbf-anl"]),
  },
} as const;

/** What paints over or through what it holds, rather than colouring text. */
export const DARK_PAINT = {
  compose: {
    sprite: [
      ...[COMPOSE_WINDOW, PANE].flatMap((surface) =>
        parts(surface, [
          ".btC .aaA",
          ".btC .og",
          ".btC .J-JN-M-I-JG",
          // The formatting bar's.
          ".aX .J-Z .aaA",
          ".aX .J-Z .J-Z-M-I-JG",
          // The trimmed content's chip.
          ".qz .et img.ajT",
        ])
      ),
      // The reply type's and the pop-out's, in the reply's header.
      ...parts(PANE, ["table.IG img.mL", "table.IG span.Sz.SB"]),
      // The From row's arrow, on an account that sends as another address.
      ...parts(COMPOSE_WINDOW, [".az2 .J-JN-M-I-JG"]),
    ],
    // The reply type's arrow, a background of the button's own pseudo-element.
    afterSprite: parts(PANE, ["table.IG .J-JN-M-I.Un"]),
  },
  message: {
    // The Show details arrow under each sender.
    sprite: parts(PANE, ['td.ady > div.ajy[role="button"] > img.ajz']),
    // An unstarred message's star, Gmail's dark outline drawn as its
    // `::before`.
    star: parts(PANE, ['[role="checkbox"][aria-checked="false"] > .T-KT']),
    // A starred one, in whichever colour its person picked, lightened alike,
    // so no rule needs to know the colour.
    starred: parts(PANE, ['[role="checkbox"][aria-checked="true"] > .T-KT']),
    // An attachment tile's folded corner, a white sprite as its `::after`.
    corner: parts(TILE, [".aSI"]),
  },
  menu: {
    hover: parts(MENU, [".J-N-JT"]),
    sprite: parts(MENU, [".J-N-JX"]),
    divider: parts(MENU, [".J-Kh"]),
  },
} as const;

export const PANE_SURFACE = {
  pane: [PANE],
  // The reply bar sticks to the pane's bottom over the thread, so it takes
  // the pane's own colour, opaque, as Gmail's white is.
  stickyBar: parts(PANE, [".btDi4d"]),
  // The white around a reply's own card.
  bars: parts(PANE, [".nr.wR"]),
  // The reply's Send bar, once it sticks to the bottom, opaque as the strip
  // below it, which hides what scrolls beneath; Gmail draws its white 8 px
  // wider than the reply's card, as a pseudo-element, unseen on its white pane.
  sendBar: parts(PANE, [".aDj.ahe"]),
  // Behind the Send bar, from its top to past the pane, and the strip below
  // it once it sticks, which hide the reply's text scrolled beneath.
  belowSendBar: parts(PANE, [".aC2", ".aC3"]),
} as const;

/**
 * What paints an attachment's tile white: its link, the box around the file
 * type's icon, and the bar its name is on. `.aZo` itself paints nothing.
 */
const ATTACHMENT_SURFACE = parts(TILE, [".aQy", ".aSG", ".aYy"]);

/** A reply inline in a thread: its card, its header row and the frame around its editor. */
const REPLY_SURFACE = parts(PANE, ["td.I5", "table.IG", ".qz"]);

/**
 * Gmail's light pills in a reply and the docked compose: the formatting bar,
 * the undo and redo pill and the trimmed content's chip. `.Bswxkd` reads as
 * a generated class, which nothing steadier around it names, so it is
 * fragile.
 */
const COMPOSE_PILLS = [COMPOSE_WINDOW, PANE].flatMap((surface) =>
  parts(surface, ['.aX .J-Z[role="toolbar"]', ".Bswxkd", ".qz .et .ajR"])
);

export const COMPOSE_SURFACE = {
  window: parts(COMPOSE_WINDOW, [".aaZ"]),
  header: parts(COMPOSE_WINDOW, [".l.m"]),
  clear: parts(COMPOSE_WINDOW, [
    ".aGb",
    ".aDj",
    ".qz",
    "input.agP",
    "input.aoT",
  ]),
} as const;

const PRINT_VIEW_LINK = 'a[href*="view=lg"][href*="permmsgid="]';

/**
 * Gmail inserts its trimmed parts beside the sender's own top-level elements,
 * in the body's one wrapper: its ••• button, then the folded quote after it.
 * Only these classes and this shape tell them from mail.
 */
const TRIMMED_TOGGLE = `.adO > ${BODY} > div > .yj6qo.ajU:has(> .ajR[role="button"])`;

export const HOOKS: readonly Hook[] = [
  {
    name: "footer",
    scope: "chrome",
    anchors: [
      `[role="contentinfo"]:has(${POLICY_LINK})`,
      // With the reading pane on, the footer's parts are in the pane's
      // placeholder, outside any contentinfo and beside its own heading.
      `.apa .apO:has(${POLICY_LINK})`,
      `.apa .apc:has(${STORAGE_LINK})`,
    ],
    requiredIn: [],
    // The storage link is witnessed only in the placeholder: in the list's
    // footer the contentinfo anchor already holds it, and anywhere else, such
    // as a storage warning in the page, no footer match would contain it.
    witness: `:is(${POLICY_LINK}, .apa ${STORAGE_LINK})`,
  },
  {
    name: "promo",
    scope: "chrome",
    // The upgrade button is an onramp container too, but in the header.
    anchors: ['[role="main"] [data-rp-onramp-container]'],
    requiredIn: [],
  },
  {
    name: "upgrade",
    scope: "chrome",
    anchors: ['[data-pep-id="global-pep-gmail"]'],
    requiredIn: [],
    // The button is itself one of Google's onramp containers.
    witness: "header [data-rp-onramp-container]",
  },
  {
    name: "conversation",
    scope: "conversation",
    // A collapsed message's item holds no message id; the open one's does.
    anchors: [`[role="list"]:has(> [role="listitem"] ${MESSAGE})`],
    requiredIn: ["thread"],
    witness: MESSAGE,
  },
  {
    name: "attachments",
    scope: "message",
    anchors: [".hq.gt"],
    requiredIn: [],
    witness: "[download_url]",
  },
  {
    name: "trimmed",
    scope: "body",
    anchors: [`${TRIMMED_TOGGLE} ~ .adL`, `${TRIMMED_TOGGLE} ~ .adL > .h5`],
    requiredIn: [],
  },
  {
    name: "trimmedToggle",
    scope: "body",
    anchors: [TRIMMED_TOGGLE],
    requiredIn: [],
  },
  {
    name: "refresh",
    scope: "chrome",
    // Gmail's action code for its Refresh control, which stays in the page,
    // hidden, while a thread is open.
    anchors: ['div[act="20"]'],
    requiredIn: ["list"],
  },
  {
    name: "darkPane",
    scope: "surface",
    anchors: Object.values(PANE_SURFACE).flat(),
    requiredIn: ["thread"],
    witness: "h2[data-legacy-thread-id]",
  },
  {
    name: "darkPaneText",
    scope: "ink",
    anchors: [
      ...DARK_TEXT.pane.secondary,
      ...DARK_TEXT.pane.button,
      ...DARK_TEXT.pane.icon,
    ],
    requiredIn: ["thread"],
  },
  {
    name: "darkSubject",
    scope: "ink",
    anchors: DARK_TEXT.pane.subject,
    requiredIn: ["thread"],
    witness: "h2[data-legacy-thread-id]",
  },
  {
    name: "darkSender",
    scope: "ink",
    anchors: DARK_TEXT.pane.sender,
    requiredIn: ["thread"],
  },
  {
    name: "darkCompose",
    scope: "surface",
    anchors: Object.values(COMPOSE_SURFACE).flat(),
    requiredIn: [],
    // A reply inline in a thread is compose too, but in no window.
    witness: '[role="dialog"] [data-compose-id]',
  },
  {
    name: "darkReply",
    scope: "surface",
    anchors: REPLY_SURFACE,
    requiredIn: [],
    witness: `${PANE} [data-compose-id]`,
  },
  {
    name: "darkComposePills",
    scope: "surface",
    anchors: COMPOSE_PILLS,
    requiredIn: [],
  },
  {
    name: "darkComposeText",
    scope: "ink",
    anchors: Object.values(DARK_TEXT.compose).flat(),
    requiredIn: [],
  },
  {
    name: "darkComposePaint",
    scope: "leaf",
    anchors: Object.values(DARK_PAINT.compose).flat(),
    requiredIn: [],
  },
  {
    name: "darkMessagePaint",
    scope: "message",
    anchors: Object.values(DARK_PAINT.message).flat(),
    requiredIn: [],
  },
  {
    name: "darkAttachmentTile",
    scope: "message",
    anchors: ATTACHMENT_SURFACE,
    requiredIn: [],
  },
  {
    name: "darkAttachmentText",
    scope: "ink",
    anchors: Object.values(DARK_TEXT.attachment).flat(),
    requiredIn: [],
  },
  {
    // Gmail's light shadow along the sticky reply bar's top edge. A leaf, so
    // the bar is taken only while it holds no reply's draft.
    name: "darkPaneEdge",
    scope: "leaf",
    anchors: PANE_SURFACE.stickyBar,
    requiredIn: [],
  },
  {
    name: "editorCard",
    scope: "card",
    // The editor's own cell, white in Gmail's compose and inline reply alike.
    anchors: ['td.Ap:has([g_editable="true"])'],
    requiredIn: ["compose"],
    witness: '[g_editable="true"]',
  },
  {
    name: "bodyCard",
    scope: "card",
    anchors: [`.ii.gt:has(> ${BODY})`],
    requiredIn: ["thread"],
    witness: BODY,
  },
  {
    name: "darkMenu",
    scope: "popup",
    // Quick settings is one of Gmail's menus too.
    anchors: [MENU],
    requiredIn: [],
  },
  {
    name: "darkMenuText",
    scope: "popup",
    anchors: Object.values(DARK_TEXT.menu).flat(),
    requiredIn: [],
  },
  {
    name: "darkMenuPaint",
    scope: "leaf",
    anchors: Object.values(DARK_PAINT.menu).flat(),
    requiredIn: [],
  },
  {
    name: "darkDialog",
    scope: "popup",
    anchors: [DIALOG],
    requiredIn: [],
  },
  {
    name: "darkDialogText",
    scope: "popup",
    anchors: Object.values(DARK_TEXT.dialog).flat(),
    requiredIn: [],
  },
  {
    name: "sentNotice",
    scope: "chrome",
    // Gmail's "Message sent" bar, by its Undo and View message links.
    anchors: [".vh:has(#link_undo):has(#link_vsm)"],
    requiredIn: [],
  },
  {
    name: "sentUndo",
    scope: "chrome",
    // The Undo link of that bar, which takes a send back while it shows.
    anchors: [".vh:has(#link_vsm) #link_undo"],
    requiredIn: [],
  },
  {
    name: "sender",
    scope: "list",
    // What a row's sender cell shows first: its first sender, whose address
    // Gmail keeps in `email`, or, in a row that is only a draft, Gmail's
    // label with no address, which keeps the icon's room so it lines up with
    // the names. A thread's other senders follow, in a `.bA4` of their own or,
    // live, in the first one beside it.
    anchors: ['tr[role="row"] .yW > .bA4:not(.bA4 ~ .bA4) > :first-child'],
    // An empty list has no row, so only a row with a sender the anchor
    // misses says it broke.
    requiredIn: [],
    witness: 'tr[role="row"]:has([email])',
  },
  {
    name: "clipped",
    scope: "body",
    // Gmail's "View entire message" below a body it cut, beside the sender's
    // own top-level elements in the body's one wrapper, or, for a body Gmail
    // keeps in a `dir` wrapper, beside that; the link's message is checked
    // against the enclosing one before anything loads.
    anchors: [
      `${BODY} > div > .iX > ${PRINT_VIEW_LINK}`,
      `${BODY} > .iX > ${PRINT_VIEW_LINK}`,
    ],
    requiredIn: [],
    witness: PRINT_VIEW_LINK,
  },
  {
    name: "replyRow",
    scope: "chrome",
    // Reply and Forward below a conversation, with Reply to all between them
    // when it has several recipients. Gone while the thread holds a draft.
    anchors: ['.amn > span[role="link"]'],
    requiredIn: [],
    witness: ".amn",
  },
  {
    name: "unreadCount",
    scope: "chrome",
    // Gmail's count beside Inbox in the navigation, "1 : 2" under Important
    // first. Gmail draws none at 0, and nothing else carries the number but
    // translated text, so it has no witness and is never required.
    anchors: [`${INBOX_ROW} .bsU`],
    requiredIn: [],
  },
  {
    name: "composeButton",
    scope: "chrome",
    // Gmail's own name for the button, in every density and rail state,
    // where its classes change between builds.
    anchors: ['[gh="cm"]'],
    requiredIn: ["list", "thread", "compose", "settings"],
  },
  {
    name: "outOfOffice",
    scope: "chrome",
    // v3's anchor, never seen live with a reply on: ids Gmail generates in
    // creation order, so `:7` alone also names an empty element with the
    // reply off, and only the `:k` inside it says the banner is up.
    anchors: [String.raw`#\:7:has(div#\:k)`],
    requiredIn: [],
  },
];

/** What no hide may ever take, nor anything holding it. */
const PROTECTED = [
  '[gh="tl"]',
  "[data-legacy-thread-id]",
  "[data-message-id]",
  "[data-compose-id]",
  '[role="main"]',
  '[role="navigation"]',
  "input",
  "textarea",
  "[contenteditable]",
].join(", ");

/**
 * Where what matches is a person's mail or writing, not Gmail's chrome: a
 * message linking to Gmail's policy page is no footer.
 */
const AUTHORED = [
  "[data-message-id] *",
  "[data-compose-id] *",
  "[contenteditable] *",
].join(", ");

/**
 * Whatever an anchor matches, it is never something protected, nor holds one,
 * nor sits in mail, so a hook Gmail's markup moved does nothing rather than
 * hide the wrong thing.
 */
export const HOOK_GUARD = `:not(${PROTECTED}, :has(${PROTECTED}), ${AUTHORED})`;

/** What a label color paints on a part: its fill, its text, or both. */
export type LabelPaint = "fill" | "text" | "both";

/**
 * Where a label shows, by its name, `quoted` already a CSS string: its chip
 * in the list and the chip's text, its chip in an open thread's header with
 * the chip's remove button, and the icon of its row in the navigation, each
 * matched through `HOOK_GUARD`. The one hook that reads `title`, `data-name`
 * and `data-label-name`, which the registry otherwise bans: here they hold
 * the person's own label name, which Gmail shows as typed and never
 * translates, and Gmail draws a label's chip with nothing else that names
 * it. A nested label's chips carry its whole path, as `data-label-name` does,
 * where the row's `data-tooltip` holds its last part alone. Not a `Hook`,
 * since a label is on the page only where mail carries it, so the health
 * check has nothing to require.
 */
export const labelAnchors = (
  quoted: string
): readonly { anchor: string; paint: LabelPaint }[] => [
  { anchor: `.at[title=${quoted}]`, paint: "fill" },
  { anchor: `.at[title=${quoted}] *`, paint: "text" },
  { anchor: `.ahR .hN[data-name=${quoted}]`, paint: "both" },
  { anchor: `.ahR .hO[data-name=${quoted}]`, paint: "both" },
  { anchor: `.aim:has([data-label-name=${quoted}]) .aEe`, paint: "fill" },
];

const EDITING = ["[data-compose-id]", "[contenteditable]"];

const isOrHolds = (selectors: readonly string[]) =>
  `${selectors.join(", ")}, :has(${selectors.join(", ")})`;

const within = (selectors: readonly string[]) =>
  selectors.map((selector) => `${selector} *`).join(", ");

/**
 * Another list of messages below the subject. Spelled from the subject's
 * children because linkedom, which the unit tests select with, lets a bare
 * `:has(a b)` find `a` at the subject itself.
 */
const NESTED_LIST = `> [role="list"] ${MESSAGE}, > * [role="list"] ${MESSAGE}`;

/**
 * Each scope's guard. A part of a message is inside one, and is never a
 * message, the body or a draft, nor holds one, nor sits in a draft; Gmail's
 * own part around the body never sits in it either. The thread's list is in
 * the main region and never in mail, and is never the inbox's list, the
 * navigation or the main region, nor holds them or another list of
 * messages: reordering hides nothing, so it may hold a draft, which moves
 * with its message.
 *
 * Surfaces, ink and popups never test what they hold: a `:has` on each of
 * the dark theme's text rules made opening a thread recalculate style about
 * 8 to 15% longer, against 3.5% without. A surface and ink set only colours
 * and a background, which the card at each body and editor sets back to
 * Gmail's own, so both take the same guard and may sit in a message. A popup
 * and its text are refused anywhere in a message, since Gmail draws its
 * menus and dialogs outside them. Whatever paints over what it holds is a
 * leaf, which keeps the test.
 */
const OUTSIDE_MAIL = `:not(${MESSAGE}, ${BODY}, ${EDITOR}, ${within([BODY, EDITOR])})`;

const OUTSIDE_MESSAGES = `:not(${MESSAGE}, ${BODY}, ${EDITOR}, ${within([MESSAGE, BODY, EDITOR])})`;

/** Gmail's list of mail, which holds no message, draft or editable region. */
const LIST = ':is([gh="tl"] *)';

const GUARDS: Record<HookScope, string> = {
  chrome: HOOK_GUARD,
  message: `:is(${MESSAGE} *):not(${isOrHolds([MESSAGE, BODY, ...EDITING])}, ${within([BODY, ...EDITING])})`,
  body: `:is(${MESSAGE} ${BODY} *):not(${isOrHolds([MESSAGE, BODY, ...EDITING])}, ${within(EDITING)})`,
  conversation: `:is([role="main"] *):not(${isOrHolds(['[gh="tl"]', '[role="navigation"]', '[role="main"]'])}, :has(${NESTED_LIST}), ${within([MESSAGE, ...EDITING])})`,
  surface: OUTSIDE_MAIL,
  ink: OUTSIDE_MAIL,
  leaf: `:not(${isOrHolds([MESSAGE, BODY, EDITOR])}, ${within([MESSAGE, BODY, EDITOR])})`,
  card: `:is(${MESSAGE} *, [data-compose-id] *):not(${MESSAGE}, ${BODY}, ${EDITOR}, :has(${MESSAGE}), ${within([BODY, EDITOR])})`,
  popup: OUTSIDE_MESSAGES,
  list: LIST,
};

/**
 * The part of a message that holds its attachment block, and so the body
 * beside it: in a message, never the body nor in it, never in a draft, never a
 * message or a draft nor holding one.
 */
export const HOLDER_GUARD = `:is(${MESSAGE} *):not(${isOrHolds([MESSAGE, ...EDITING])}, ${BODY}, ${within([BODY, ...EDITING])})`;

/** A witness in mail says nothing of Gmail's own parts. */
const WITNESS_GUARDS: Record<HookScope, string> = {
  chrome: `:not(${AUTHORED})`,
  message: `:is(${MESSAGE} *):not(${within([BODY, ...EDITING])})`,
  body: `:is(${MESSAGE} ${BODY} *):not(${within(EDITING)})`,
  conversation: `:is([role="main"] *):not(${within([MESSAGE, ...EDITING])})`,
  surface: `:not(${AUTHORED})`,
  ink: `:not(${AUTHORED})`,
  leaf: `:not(${AUTHORED})`,
  card: `:is(${MESSAGE} *, [data-compose-id] *):not(${within([EDITOR])})`,
  popup: `:not(${AUTHORED})`,
  list: LIST,
};

/** What an anchor's rule and the health check both select. */
export const guardedSelector = (hook: Hook, anchor: string) =>
  `${anchor}${GUARDS[hook.scope]}`;

export const witnessSelector = (hook: Hook, witness: string) =>
  `${witness}${WITNESS_GUARDS[hook.scope]}`;

export const findHook = (name: HookName): Hook => {
  const hook = HOOKS.find((candidate) => candidate.name === name);

  if (!hook) {
    throw new Error(`No hook is named ${name}`);
  }

  return hook;
};

/** The registry as the page selects it, which main builds once and sends. */
export const pageHooks = (): PageHook[] =>
  HOOKS.map((hook) => ({
    name: hook.name,
    selectors: hook.anchors.map((anchor) => guardedSelector(hook, anchor)),
    ...(hook.witness === undefined
      ? {}
      : { witness: witnessSelector(hook, hook.witness) }),
    requiredIn: hook.requiredIn,
  }));
