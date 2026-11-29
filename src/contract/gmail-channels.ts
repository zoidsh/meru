// Apart from the schemas in gmail.ts, so Gmail's preload carries no zod.

import { GMAIL_FEATURES } from "#core/gmail-hooks.ts";
import type {
  GmailFeatures,
  GmailView,
  HookName,
  HookStatus,
} from "#core/gmail-hooks.ts";

export type { GmailFeatures } from "#core/gmail-hooks.ts";

export const GMAIL_CHANNELS = {
  /** Page to main: the handshake, with no payload. */
  sync: "gmail:sync",
  /** Main to page: `GmailFeatures`, after the handshake and on every change. */
  features: "gmail:features",
  /** Page to main: a `GmailHealth`, when it differs from the last one sent. */
  health: "gmail:health",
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
  /** How long the check took. */
  ms: number;
}

/** The page's check of a features message, the same as main's schema. */
export const isGmailFeatures = (value: unknown): value is GmailFeatures => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const keys = Object.keys(value);

  return (
    keys.length === GMAIL_FEATURES.length &&
    GMAIL_FEATURES.every(
      (feature) =>
        Object.hasOwn(value, feature) &&
        typeof (value as Record<string, unknown>)[feature] === "boolean"
    )
  );
};
