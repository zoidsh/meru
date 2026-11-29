import { cssString } from "./css-string.ts";
import { findHook, guardedSelector } from "./gmail-hooks.ts";

/** Google's favicon service, which main asks with nothing of the account. */
export const SENDER_ICON_SERVICE = "https://www.google.com/s2/favicons";

/** How long a domain's answer, an icon or none, is kept before it is asked again. */
export const SENDER_ICON_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** At most this many domains are kept on disk, the oldest answers going first. */
export const SENDER_ICON_LIMIT = 2000;

/** At most this many domains of a page are read from one report, or kept for it. */
export const SENDER_DOMAINS_MAX = 200;

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/u;

/**
 * A host name of two labels or more, in lower case, as an address's domain is
 * once its internationalized labels are written as `xn--`: nothing else is
 * ever fetched, written to disk or put in a stylesheet. A last label of digits
 * alone, an address's numeric host, is none.
 */
export const isSenderDomain = (value: unknown): value is string => {
  if (typeof value !== "string" || value.length > 253) {
    return false;
  }

  const labels = value.split(".");

  return (
    labels.length >= 2 &&
    labels.every((label) => LABEL.test(label)) &&
    !/^\d+$/u.test(labels.at(-1) ?? "")
  );
};

/** The domain of an address, when it is a host name. */
export const senderDomain = (address: string) => {
  const at = address.lastIndexOf("@");
  const domain = address.slice(at + 1).toLowerCase();

  return at > 0 && isSenderDomain(domain) ? domain : undefined;
};

/** Where `service` is asked for the domain's icon, at twice the size drawn. */
export const senderIconUrl = (service: string, domain: string) =>
  `${service}?domain=${encodeURIComponent(domain)}&sz=32`;

const startsWith = (bytes: Uint8Array, signature: readonly number[], at = 0) =>
  signature.every((byte, index) => bytes[at + index] === byte);

const ascii = (text: string) =>
  [...text].map((each) => each.codePointAt(0) ?? 0);

/** The image type of an icon, by its first bytes; none for anything else. */
export const senderIconType = (bytes: Uint8Array) => {
  if (startsWith(bytes, [0x89, ...ascii("PNG\r\n")])) {
    return "image/png";
  }

  if (startsWith(bytes, ascii("GIF8"))) {
    return "image/gif";
  }

  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return "image/jpeg";
  }

  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) {
    return "image/webp";
  }

  return startsWith(bytes, [0, 0, 1, 0]) ? "image/x-icon" : undefined;
};

const DATA_URL =
  /^data:image\/(?:png|gif|jpeg|webp|x-icon);base64,[A-Za-z0-9+/]+={0,2}$/u;

/** Whether `url` is an icon as main writes one, which no quote or bracket can be in. */
export const isSenderIconUrl = (value: unknown): value is string =>
  typeof value === "string" && DATA_URL.test(value);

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
