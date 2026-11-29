/** Meru's website, whose pricing Meru Pro's Upgrade opens. */
export const MERU_WEBSITE_URL = "https://meru.so/";

/** Google's list of Gmail's keyboard shortcuts, which v3's Help menu opens. */
export const GMAIL_SHORTCUTS_URL =
  "https://support.google.com/mail/answer/6594";

/**
 * Where a person writes to Meru's support: the address v3's Help menu
 * writes to. Change it here alone.
 */
export const SUPPORT_ADDRESS = "tim@meru.so";

/** A `mailto:` link to support with `subject`, and `body` if given, filled in. */
export const supportMailto = (subject: string, body?: string) =>
  `mailto:${SUPPORT_ADDRESS}?subject=${encodeURIComponent(subject)}${
    body === undefined ? "" : `&body=${encodeURIComponent(body)}`
  }`;
