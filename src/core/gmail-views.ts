import type { SettingKey } from "./settings.ts";

/**
 * The views of Gmail's page a hook can be required in. More than one can
 * show at once: a thread beside the list in the reading pane, compose over
 * either.
 */
export const GMAIL_VIEWS = ["list", "thread", "compose", "settings"] as const;

export type GmailView = (typeof GMAIL_VIEWS)[number];

/**
 * What tells each view, anchored on what Gmail uses for its own behaviour.
 * Settings is told by the location's hash alone.
 */
export const VIEW_ANCHORS = {
  /** Present while a thread is open too, so it counts only while visible. */
  list: '[gh="tl"]',
  thread: "h2[data-legacy-thread-id]",
  compose: "[data-compose-id]",
} as const satisfies Record<Exclude<GmailView, "settings">, string>;

export const HOOK_NAMES = [
  "footer",
  "promo",
  "upgrade",
  "conversation",
  "attachments",
  "trimmed",
  "trimmedToggle",
  "refresh",
  "darkPane",
  "darkPaneText",
  "darkSubject",
  "darkSender",
  "darkCompose",
  "darkReply",
  "darkComposePills",
  "darkComposeText",
  "darkComposePaint",
  "darkMessagePaint",
  "darkAttachmentTile",
  "darkAttachmentText",
  "darkPaneEdge",
  "editorCard",
  "bodyCard",
  "darkMenu",
  "darkMenuText",
  "darkMenuPaint",
  "darkDialog",
  "darkDialogText",
  "sentNotice",
  "sentUndo",
  "sender",
  "clipped",
  "replyRow",
  "unreadCount",
  "composeButton",
  "outOfOffice",
] as const;

export type HookName = (typeof HOOK_NAMES)[number];

export const MESSAGE = "[data-message-id]";

/** A message's text as the sender wrote it, which Gmail renders in here. */
export const BODY = ".a3s";

export const GMAIL_FEATURES = [
  "hideInboxFooter",
  "hidePromoBanner",
  "hideUpgradeButton",
  "hideOutOfOfficeBanner",
  "reverseConversation",
  "moveAttachmentsToTop",
  "showTrimmedContent",
  "extendDarkTheme",
  "showSenderIcons",
  "loadClippedMessages",
  "replyForwardInPopOut",
  "openComposeInNewWindow",
] as const satisfies readonly SettingKey[];

export type GmailFeature = (typeof GMAIL_FEATURES)[number];

export type GmailFeatures = Record<GmailFeature, boolean>;

/** The settings a page's switches follow, one for one. */
export const gmailFeatures = (
  read: (feature: GmailFeature) => boolean
): GmailFeatures =>
  Object.fromEntries(
    GMAIL_FEATURES.map((feature) => [feature, read(feature)])
  ) as GmailFeatures;

/**
 * What a page inserts: each switch as it is, but the dark theme only while
 * Gmail's own theme is Dark and no card is broken, since mail outside its
 * card would be the sender's dark text on the dark pane.
 */
export const insertedFeatures = (
  switches: GmailFeatures,
  page: { dark: boolean; cardsBroken: boolean }
): GmailFeatures => ({
  ...switches,
  extendDarkTheme: switches.extendDarkTheme && page.dark && !page.cardsBroken,
});

/**
 * A hook as the page selects it, built by main from the registry: each
 * anchor and the witness already through the hook's guard.
 */
export interface PageHook {
  name: HookName;
  selectors: readonly string[];
  witness?: string;
  requiredIn: readonly GmailView[];
}

export const HOOK_STATUSES = ["matched", "broken", "absent"] as const;

export type HookStatus = (typeof HOOK_STATUSES)[number];

/** Whether a hook's witness is on the page, and if so inside a match. */
export type Witness = "none" | "covered" | "uncovered";

const isRequired = (
  requiredIn: readonly GmailView[],
  views: readonly GmailView[]
) => requiredIn.some((view) => views.includes(view));

/**
 * A hook is broken when its content is on the page and it misses it: its
 * witness shows outside every match, or it matches nothing in a view that
 * always has it. Missing anywhere else, it is absent, which says nothing.
 */
export const decideHook = (
  requiredIn: readonly GmailView[],
  views: readonly GmailView[],
  matched: boolean,
  witness: Witness
): HookStatus => {
  if (witness === "uncovered") {
    return "broken";
  }

  if (matched) {
    return "matched";
  }

  return isRequired(requiredIn, views) ? "broken" : "absent";
};

/** The views a page shows, from what its view anchors found and its hash. */
export const detectViews = (
  found: Record<keyof typeof VIEW_ANCHORS, boolean>,
  hash: string
): GmailView[] =>
  GMAIL_VIEWS.filter((view) =>
    view === "settings" ? hash.startsWith("#settings") : found[view]
  );
