import { t } from "@lingui/core/macro";

import { menuItem } from "#core/context-menu.ts";
import type { Capability } from "#core/entitlement.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import {
  emailAddressOf,
  lookUpText,
  pageMenu,
  searchUrl,
  suggestionOf,
} from "#core/page-menu.ts";
import type {
  PageClick,
  PageHost,
  PageMenuItemId,
  SuggestionId,
} from "#core/page-menu.ts";
import type { Platform } from "#core/platform.ts";
import type { TabKey } from "#core/tabs.ts";
import { menuText } from "#core/tray.ts";
import type { Clipboard } from "#platform/clipboard.ts";
import type { PageMenuTarget } from "#platform/page-menu.ts";
import type { SystemBrowser } from "#platform/system-browser.ts";

import { roleLabel } from "./application-menu.ts";
import { nativeMenu } from "./context-menu.ts";
import type { Downloads } from "./downloads.ts";
import { MENU_LABELS, proMenuItem } from "./menu-labels.ts";
import type { SenderIdentity } from "./senders.ts";

export interface PageMenuDeps {
  platform: Platform;
  /** What a web contents is, by its id, as the registry has it now. */
  identify: (webContentsId: number) => SenderIdentity | undefined;
  isGmailTab: (key: TabKey) => boolean;
  /** The Meru link of the message a Gmail tab's page at `url` shows, if any. */
  messageLinkOf: (key: TabKey, url: string) => string | undefined;
  can: (capability: Capability) => boolean;
  clipboard: Clipboard;
  /** Where Meru's own links open, as Open in Default Browser's do. */
  browser: SystemBrowser;
  downloads: Pick<Downloads, "saveAs">;
  log: Log;
}

type FixedId = Exclude<PageMenuItemId, SuggestionId>;

// Look Up's selection goes in after Lingui, which would decode `\xHH` and
// `\uHHHH` in a value it put in itself.
const SELECTION = "{selection}";

/** Each fixed item's label, in the person's language as it is when called. */
const LABELS: Record<FixedId, () => string> = {
  noGuesses: () =>
    t({
      message: "No Guesses Found",
      comment:
        "Disabled item of a page's context menu, in place of spelling suggestions, when the spell checker has none for the misspelt word",
    }),
  learnSpelling: () =>
    t({
      message: "Learn Spelling",
      comment:
        "Item of a page's context menu on a misspelt word that adds it to the dictionary, so it is no longer marked",
    }),
  lookUp: () =>
    t({
      message: `Look Up “${SELECTION}”`,
      comment:
        "Item of a page's context menu on macOS that shows the system's definition of the selected text; {SELECTION} is that text, cut short",
    }),
  searchWithGoogle: () =>
    t({
      message: "Search with Google",
      comment:
        "Item of a page's context menu that searches Google for the selected text in the default browser",
    }),
  cut: () => roleLabel("cut", ""),
  copy: () => roleLabel("copy", ""),
  paste: () => roleLabel("paste", ""),
  pasteAndMatchStyle: () => roleLabel("pasteAndMatchStyle", ""),
  selectAll: () => roleLabel("selectAll", ""),
  saveImageAs: () =>
    t({
      message: "Save Image As…",
      comment:
        "Item of a page's context menu on an image that asks where to save it, then downloads it",
    }),
  copyImage: () =>
    t({
      message: "Copy Image",
      comment: "Item of a page's context menu that copies the image clicked",
    }),
  copyImageAddress: () =>
    t({
      message: "Copy Image Address",
      comment:
        "Item of a page's context menu that copies the address of the image clicked",
    }),
  copyEmailAddress: () =>
    t({
      message: "Copy Email Address",
      comment:
        "Item of a page's context menu on an email link that copies the address it writes to",
    }),
  copyLinkAddress: () =>
    t({
      message: "Copy Link Address",
      comment:
        "Item of a page's context menu on a link that copies where it goes",
    }),
  copyMessageLink: () =>
    t({
      message: "Copy Message Link",
      comment:
        "Item of the menu of Gmail's page on an open message or conversation that copies a Meru link to it, which opens it in Meru again",
    }),
  shareMessageLink: () =>
    t({
      message: "Share",
      comment:
        "Submenu of the menu of Gmail's page on macOS, on an open message or conversation, that shares a Meru link to it through the system's Share menu",
    }),
  copyUrl: MENU_LABELS.copyUrl,
  openInBrowser: MENU_LABELS.openInBrowser,
  inspectElement: () =>
    t({
      message: "Inspect Element",
      comment:
        "Item of a page's context menu that opens the developer tools at the element clicked",
    }),
};

/**
 * An item's label: a suggestion as Chromium gives it, read as text, Look Up with the
 * selection, Copy Message Link and Share marked for the Meru Pro they need.
 */
export const pageMenuLabel =
  (click: PageClick, platform: Platform, host?: PageHost) =>
  (id: PageMenuItemId) => {
    const suggestion = suggestionOf(click, id);

    if (suggestion !== undefined) {
      return menuText(suggestion, platform);
    }

    const fixed = LABELS[id as FixedId]();

    if (id === "lookUp") {
      return fixed.replace(SELECTION, () => lookUpText(click.selection));
    }

    return (id === "copyMessageLink" || id === "shareMessageLink") &&
      host?.kind === "tab" &&
      host.messageLink?.allowed === false
      ? (proMenuItem(fixed).label ?? fixed)
      : fixed;
  };

/** The text a copying item writes. */
const copied = (
  item:
    | "copyImageAddress"
    | "copyEmailAddress"
    | "copyLinkAddress"
    | "copyMessageLink"
    | "copyUrl",
  click: PageClick,
  target: PageMenuTarget,
  host: PageHost
) => {
  switch (item) {
    case "copyMessageLink": {
      // Offered only with a link.
      return host.kind === "tab" ? (host.messageLink?.link ?? "") : "";
    }
    case "copyImageAddress": {
      return click.image?.url ?? "";
    }
    case "copyEmailAddress": {
      return emailAddressOf(click.linkUrl) ?? "";
    }
    case "copyLinkAddress": {
      return click.linkUrl;
    }
    default: {
      return target.url();
    }
  }
};

type PageIdentity = Extract<
  SenderIdentity,
  { role: "content-view" | "child-window" }
>;

/**
 * Whether a web contents is a page Meru shows, a tab's view or a window a
 * page opened, rather than one of Meru's own documents or one the registry
 * does not know.
 */
export const isPage = (
  identity: SenderIdentity | undefined
): identity is PageIdentity =>
  identity?.role === "content-view" || identity?.role === "child-window";

/** Where a web contents is shown, if it is a page that gets the menu. */
export const pageHostOf = (
  identity: SenderIdentity | undefined,
  url: string,
  {
    isGmailTab,
    messageLinkOf,
    can,
  }: Pick<PageMenuDeps, "isGmailTab" | "messageLinkOf" | "can">
): PageHost | undefined => {
  if (!isPage(identity)) {
    return undefined;
  }

  if (identity.role !== "content-view") {
    return { kind: "child-window" };
  }

  const gmail = isGmailTab(identity);
  const link = gmail ? messageLinkOf(identity, url) : undefined;

  return {
    kind: "tab",
    gmail,
    url,
    ...(link !== undefined && {
      messageLink: { link, allowed: can("messageLink") },
    }),
  };
};

/**
 * The native menu of a right click in a page Meru shows, popped up at the
 * pointer in the frame clicked. Which web contents is a page, and whether it
 * is Gmail's tab, is read at the click; an item runs only if the menu,
 * worked out again as it is chosen, still offers it enabled.
 */
export const createPageMenu = ({
  platform,
  identify,
  isGmailTab,
  messageLinkOf,
  can,
  clipboard,
  browser,
  downloads,
  log,
}: PageMenuDeps) => {
  const saveImage = (click: PageClick, target: PageMenuTarget) => {
    const url = click.image?.url ?? "";

    if (url === "") {
      // Chromium gives no address for an image past its longest URL.
      log("page-image-unsaved", { reason: "no-address" });
    } else {
      downloads.saveAs(url, target.download);
    }
  };

  const actFixed = async (
    fixed: FixedId,
    click: PageClick,
    target: PageMenuTarget,
    host: PageHost
  ) => {
    switch (fixed) {
      case "learnSpelling": {
        target.learnSpelling(click.misspelledWord);
        break;
      }
      case "lookUp": {
        target.lookUp();
        break;
      }
      case "searchWithGoogle": {
        await browser.open(searchUrl(click.selection));
        break;
      }
      case "cut":
      case "copy":
      case "paste":
      case "pasteAndMatchStyle":
      case "selectAll": {
        target.edit(fixed);
        break;
      }
      case "saveImageAs": {
        saveImage(click, target);
        break;
      }
      case "copyImage": {
        target.copyImage();
        break;
      }
      case "copyImageAddress":
      case "copyEmailAddress":
      case "copyLinkAddress":
      case "copyMessageLink":
      case "copyUrl": {
        await clipboard.writeText(copied(fixed, click, target, host));
        break;
      }
      case "openInBrowser": {
        await browser.open(target.url());
        break;
      }
      case "inspectElement": {
        target.inspectElement();
        break;
      }
      // Disabled, or macOS's Share submenu, which the system acts on.
      case "shareMessageLink":
      case "noGuesses": {
        break;
      }
      default: {
        fixed satisfies never;
      }
    }
  };

  const act = async (
    item: PageMenuItemId,
    click: PageClick,
    target: PageMenuTarget,
    host: PageHost
  ) => {
    const suggestion = suggestionOf(click, item);

    if (suggestion === undefined) {
      // Every id but a suggestion's is a fixed one.
      await actFixed(item as FixedId, click, target, host);
    } else {
      target.replaceMisspelling(suggestion);
    }
  };

  return {
    /** Pops up the menu of a right click in the web contents `webContentsId`. */
    open: (webContentsId: number, click: PageClick, target: PageMenuTarget) => {
      const hostNow = () =>
        target.isDestroyed()
          ? undefined
          : pageHostOf(identify(webContentsId), target.url(), {
              isGmailTab,
              messageLinkOf,
              can,
            });
      const host = hostNow();

      if (!host) {
        return;
      }

      const entries = pageMenu(click, host, platform);

      const choose = async (item: PageMenuItemId) => {
        try {
          const now = hostNow();

          if (now && menuItem(pageMenu(click, now, platform), item)?.enabled) {
            await act(item, click, target, now);
          } else {
            log("page-menu-refused", { item: scrub.token(item) });
          }
        } catch (error) {
          log("page-menu-failed", {
            item: scrub.token(item),
            error: scrub.error(error),
          });
        }
      };

      target.popup(
        nativeMenu(entries, {
          label: pageMenuLabel(click, platform, host),
          choose,
          share: (item) =>
            item === "shareMessageLink" &&
            host.kind === "tab" &&
            host.messageLink
              ? [host.messageLink.link]
              : undefined,
        })
      );
    },
  };
};

export type PageMenu = ReturnType<typeof createPageMenu>;
