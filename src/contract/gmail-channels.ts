// Apart from the schemas in gmail.ts, so Gmail's preload carries no zod.

import { GMAIL_FEATURES } from "#core/gmail-views.ts";
import type {
  GmailFeature,
  GmailFeatures,
  GmailView,
  HookName,
  HookStatus,
  PageHook,
} from "#core/gmail-views.ts";

export type { GmailFeatures } from "#core/gmail-views.ts";

export const GMAIL_CHANNELS = {
  /** Page to main: the handshake, with no payload. */
  sync: "gmail:sync",
  /**
   * Main to page: a `GmailSetup`, once per document, on its handshake and
   * before anything else: a tab's page before its first switches, a compose
   * window's before its word to watch. The page acts on neither until it has
   * one.
   */
  setup: "gmail:setup",
  /** Main to page: `GmailFeatures`, after the handshake and on every change. */
  features: "gmail:features",
  /** Page to main: a `GmailHealth`, when it differs from the last one sent. */
  health: "gmail:health",
  /**
   * Page to main: the text of Gmail's count beside Inbox, `""` for none, when
   * it differs from the last the document sent.
   */
  unreadCount: "gmail:unread-count",
  /**
   * Page to main: whether Gmail shows its out-of-office banner, a boolean,
   * hidden or not, from each document's first check that finds a view, then
   * at each later check that finds it changed.
   */
  outOfOffice: "gmail:out-of-office",
  /**
   * Page to main: whether Gmail's own theme is Dark, a boolean, told at once
   * when it reads Dark and otherwise only from a settled check, so a
   * document's early light reading says nothing; first from each document's
   * first settled check, then on each change.
   */
  dark: "gmail:dark",
  /**
   * Main to page, with no payload: show what changed in the mailbox, by
   * Gmail's own Refresh, never a reload.
   */
  catchUp: "gmail:catch-up",
  /** Main to page: a hash to go to, as `isGmailHash` holds it. */
  navigate: "gmail:navigate",
  /**
   * Main to page, with no payload: open a new email in Gmail's compose
   * pop-out, as a Shift click on its Compose button does.
   */
  composeWindow: "gmail:compose-window",
  /**
   * Main to page, after each handshake: the person's own CSS for the page,
   * in place of what the last one inserted; empty for none.
   */
  userStyles: "gmail:user-styles",
  /**
   * Main to page, after each handshake and whenever it changes: the
   * profile's label colors as a stylesheet, in place of what the last one
   * inserted; empty for none.
   */
  labelColors: "gmail:label-colors",
  /**
   * Page to main, while `showSenderIcons` is on, as a view settles: the
   * distinct domains of the senders its list shows, nothing else of them.
   */
  senderDomains: "gmail:sender-domains",
  /**
   * Main to page: the stylesheet that draws the icons main has for the
   * domains the page reported, in place of the last; empty for none.
   */
  senderIcons: "gmail:sender-icons",
  /**
   * Main to the page of a compose window of its own, never a tab's: `true`
   * to watch for Gmail's sent notice, `false` to stop. Without it the page
   * does nothing beyond its handshake.
   */
  watchSent: "gmail:watch-sent",
  /**
   * Page to main, while `loadClippedMessages` is on: the URL of a link
   * clicked in a clipped message's frame, to open in the default browser.
   */
  clippedLink: "gmail:clipped-link",
  /** Page to main, from a window told to watch: a `SentNotice`. */
  sent: "gmail:sent",
  /** Main to a window whose send is shown as sent: press Gmail's Undo. */
  undoSent: "gmail:undo-sent",
} as const;

export const SENT_NOTICES = ["shown", "gone", "undone"] as const;

/**
 * Gmail's notice that the email was sent appeared, or went: with no compose
 * left in the page, or, `undone`, with one there, as Gmail's own Undo brings
 * the draft back.
 */
export type SentNotice = (typeof SENT_NOTICES)[number];

export const isSentNotice = (value: unknown): value is SentNotice =>
  SENT_NOTICES.includes(value as SentNotice);

/** What the page found once a view settled. */
export interface GmailHealth {
  views: GmailView[];
  hooks: Record<HookName, HookStatus>;
  /**
   * Set when the page's background is in a form that tells no theme. Dark and
   * light reach main through `gmail:dark`, and the colour itself never leaves.
   */
  theme?: "unreadable";
  /** How long the check took. */
  ms: number;
}

/** The longest name of a clipped message's frame a page takes. */
const CLIPPED_TITLE_MAX = 200;

/**
 * What a page needs of main before anything else: every feature's stylesheet,
 * the hooks it selects by, and the accessible name of a clipped message's
 * frame in Meru's language.
 */
export interface GmailSetup {
  stylesheets: Record<GmailFeature, string>;
  hooks: PageHook[];
  clippedTitle?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `value` holds exactly one entry per feature, each passing `check`. */
const isPerFeature = (value: unknown, check: (entry: unknown) => boolean) =>
  isRecord(value) &&
  Object.keys(value).length === GMAIL_FEATURES.length &&
  GMAIL_FEATURES.every(
    (feature) => Object.hasOwn(value, feature) && check(value[feature])
  );

const isStrings = (value: unknown) =>
  Array.isArray(value) && value.every((each) => typeof each === "string");

/**
 * Hook names are left to main, the only sender, which checks a report's
 * against the registry.
 */
const isPageHook = (value: unknown) =>
  isRecord(value) &&
  typeof value.name === "string" &&
  isStrings(value.selectors) &&
  (value.witness === undefined || typeof value.witness === "string") &&
  isStrings(value.requiredIn);

const isClippedTitle = (title: unknown) =>
  title === undefined ||
  (typeof title === "string" && title.length <= CLIPPED_TITLE_MAX);

/** The page's check of a setup message, which only main sends. */
export const isGmailSetup = (value: unknown): value is GmailSetup =>
  isRecord(value) &&
  isPerFeature(value.stylesheets, (sheet) => typeof sheet === "string") &&
  Array.isArray(value.hooks) &&
  value.hooks.every(isPageHook) &&
  isClippedTitle(value.clippedTitle);

/** The page's check of a features message, the same as main's schema. */
export const isGmailFeatures = (value: unknown): value is GmailFeatures =>
  isPerFeature(value, (on) => typeof on === "boolean");
