import { ipcRenderer, webFrame } from "electron";

import { GMAIL_CHANNELS, isGmailFeatures } from "#contract/gmail-channels.ts";
import type { GmailHealth } from "#contract/gmail-channels.ts";
import { gmailTheme } from "#core/gmail-dark.ts";
import { isGmailHash } from "#core/gmail-hash.ts";
import { SENDER_DOMAINS_MAX, senderDomain } from "#core/sender-icons.ts";

import { pressRefresh } from "./catch-up.ts";
import { clippedLoader } from "./clipped.ts";
import { composeInWindow, composeWindow } from "./compose.ts";
import { createFeatureSheets } from "./features.ts";
import { RECHECK_MS, checkHealth, hookMatches } from "./health.ts";
import { keepHooks, keptHooks, pageHook } from "./hooks.ts";
import { dockReplies } from "./reply-forward.ts";
import { undoSent, watchSentNotice } from "./sent.ts";
import { watchUnreadCount } from "./unread-count.ts";

// Gmail draws a view some time after it moves to it, so a check waits for it
// to settle and looks once more before calling a required hook broken.
const SETTLE_MS = 1000;
const HIDDEN_CHECK_MS = 100;
// How long after the bar goes, with no press of its Undo, a compose in the
// page says Gmail's keyboard Undo brought the draft back. A slower round trip
// reads as the send gone and closes the window, the draft kept in Drafts.
const UNDONE_SETTLE_MS = 500;
const MIN_GAP_MS = 2000;

const sheets = createFeatureSheets(webFrame);

const unreadCount = watchUnreadCount(document, (text) => {
  ipcRenderer.send(GMAIL_CHANNELS.unreadCount, text);
});

/** The setup's name for a clipped message's frame. */
let clippedTitle: string | undefined;

const loadClipped = clippedLoader(
  webFrame,
  (href) => {
    ipcRenderer.send(GMAIL_CHANNELS.clippedLink, href);
  },
  () => clippedTitle
);

/** Frames the clipped bodies shown, or takes every frame away, by the switch as it is. */
const loadClippedNow = () => {
  loadClipped(sheets.current()?.loadClippedMessages === true);
};

/** Whether Gmail's own theme is Dark, which the dark theme's layer needs. */
let gmailDark = false;

/** Whether the page's background is in a form that tells no theme, which the health report notes. */
let themeUnreadable = false;

/** What main was last told of Gmail's theme, nothing yet in this document. */
let toldDark: boolean | undefined;

/** Whether this document's first check has told main Gmail's theme. */
let themeChecked = false;

/** Whether the last settled check found a body or the editor outside its card. */
let cardsBroken = false;

let themeFrame = 0;
let themeTimer: ReturnType<typeof setTimeout> | undefined;

let stopWatchingSent: (() => void) | undefined;

let checking = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let lastRun = Number.NEGATIVE_INFINITY;
let rechecked = false;
let lastSent = "";
let lastDomains = "";

const applyAll = () => {
  sheets.page({ dark: gmailDark, cardsBroken });
};

/**
 * Gmail sets its theme after `DOMContentLoaded`, so a light reading is told
 * only from the first check on, which keeps main from undoing a reload's
 * dark. Nothing is told before main's features arrive, which main sends only
 * to a Gmail view's own page on Gmail's origin.
 */
const tellDark = (dark: boolean) => {
  if (sheets.current() && dark !== toldDark) {
    toldDark = dark;
    ipcRenderer.send(GMAIL_CHANNELS.dark, dark);
  }
};

/**
 * Reads Gmail's theme once the page is ready, at each move between views, at
 * each health check and after each press, with no observer: a theme changed
 * with neither shows at the next.
 */
const readTheme = () => {
  const theme = document.body
    ? gmailTheme(getComputedStyle(document.body).backgroundColor)
    : "light";
  const dark = theme === "dark";

  themeUnreadable = theme === "unreadable";

  if (dark !== gmailDark) {
    gmailDark = dark;
    applyAll();
  }

  if (dark) {
    tellDark(true);
  }
};

/**
 * Tells main the distinct domains of the first senders the list shows, when
 * they differ from the last told, while the sender icons are on; nothing
 * else of a row leaves the page.
 */
const reportSenders = () => {
  const hook = pageHook("sender");

  if (!sheets.current()?.showSenderIcons || !hook) {
    lastDomains = "";

    return;
  }

  const domains = new Set<string>();

  for (const sender of hookMatches(hook)) {
    const domain = senderDomain(sender.getAttribute("email") ?? "");

    if (domain) {
      domains.add(domain);
    }
  }

  const list = [...domains].slice(0, SENDER_DOMAINS_MAX);
  const key = list.join(" ");

  if (key !== lastDomains) {
    lastDomains = key;
    ipcRenderer.send(GMAIL_CHANNELS.senderDomains, list);
  }
};

/** Checks the page, and says how long to wait before checking again, if at all. */
const check = (): number | undefined => {
  const wait = lastRun + MIN_GAP_MS - performance.now();

  if (wait > 0) {
    return wait;
  }

  lastRun = performance.now();
  readTheme();
  tellDark(gmailDark);
  themeChecked = true;
  reportSenders();
  loadClippedNow();

  const found = checkHealth({
    root: document,
    hash: location.hash,
    isVisible: (element) => element.checkVisibility(),
    hooks: keptHooks(),
  });
  const ms = Math.round(performance.now() - lastRun);

  // A page that shows no view yet has drawn no navigation either, and its
  // empty count would replace what main holds from the last document.
  if (found.views.length > 0) {
    unreadCount.check();
  }

  const settled =
    found.views.length > 0 && !Object.values(found.hooks).includes("broken");

  if (!settled && !rechecked) {
    rechecked = true;

    return RECHECK_MS;
  }

  const broken =
    found.hooks.bodyCard === "broken" || found.hooks.editorCard === "broken";

  if (broken !== cardsBroken) {
    cardsBroken = broken;
    applyAll();
  }

  const report: Omit<GmailHealth, "ms"> = themeUnreadable
    ? { ...found, theme: "unreadable" }
    : found;
  const key = JSON.stringify(report);

  if (found.views.length > 0 && key !== lastSent) {
    lastSent = key;
    ipcRenderer.send(GMAIL_CHANNELS.health, {
      ...report,
      ms,
    } satisfies GmailHealth);
  }

  return undefined;
};

/**
 * Gmail's theme picker changes the theme 275 to 340 ms after a press
 * (measured live), so a press is read at the next frame, then after 500 ms
 * and 1,500 ms for a slow page. A press that expands a message in an open
 * thread is no move, so its clipped body is framed here too.
 */
const readPressed = () => {
  readTheme();

  if (themeChecked) {
    tellDark(gmailDark);
  }

  loadClippedNow();
};

const schedule = (delay: number) => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const next = check();

    if (next !== undefined) {
      schedule(next);
    }
  }, delay);
};

const viewChanged = () => {
  // Gmail moves to its first view as it draws it, after its theme is set, so
  // the theme is read here too: the settled check would come a second late.
  readTheme();
  rechecked = false;
  schedule(SETTLE_MS);
};

/** Checks once the page is up, then after each move within it. */
const startChecking = () => {
  if (checking) {
    return;
  }

  checking = true;
  // Gmail moves between views by the history API as well as by the hash,
  // which only the Navigation API hears.
  navigation.addEventListener("currententrychange", viewChanged);
  // Gmail's theme picker changes the theme with no move, on a press.
  document.addEventListener(
    "pointerup",
    () => {
      if (themeFrame === 0) {
        themeFrame = requestAnimationFrame(() => {
          themeFrame = 0;
          readPressed();
        });
      }

      clearTimeout(themeTimer);
      themeTimer = setTimeout(() => {
        readPressed();
        themeTimer = setTimeout(readPressed, 1000);
      }, 500);
    },
    { capture: true, passive: true }
  );
  viewChanged();
};

// Main answers only a Gmail view's own page on Gmail's origin, so on any
// other document this view shows, nothing below ever runs.
ipcRenderer.on(GMAIL_CHANNELS.setup, (_event, message: unknown) => {
  const kept = sheets.setup(message);

  if (kept) {
    keepHooks(kept.hooks);
    ({ clippedTitle } = kept);
  }
});
ipcRenderer.on(GMAIL_CHANNELS.features, (_event, message: unknown) => {
  if (!isGmailFeatures(message) || !sheets.switches(message)) {
    return;
  }

  readTheme();
  // Main forgets a page's domains while the icons are off.
  reportSenders();
  loadClipped(message.loadClippedMessages);
  dockReplies(message.replyForwardInPopOut);
  composeInWindow(message.openComposeInNewWindow);
  startChecking();
});
ipcRenderer.on(GMAIL_CHANNELS.catchUp, () => {
  pressRefresh(document);

  // The rows and messages Gmail's Refresh brings come with no move to hear.
  const switches = sheets.current();

  if (switches?.showSenderIcons || switches?.loadClippedMessages) {
    schedule(SETTLE_MS);
  }
});
ipcRenderer.on(GMAIL_CHANNELS.navigate, (_event, hash: unknown) => {
  if (isGmailHash(hash)) {
    location.hash = hash;
  }
});
ipcRenderer.on(GMAIL_CHANNELS.composeWindow, composeWindow);
/**
 * Inserts each stylesheet the channel sends in place of the one before; an
 * empty one removes it. One sheet per channel, so neither breaks the other:
 * a person's `@import` must come first, and an unclosed block of theirs
 * would swallow whatever followed it.
 */
const replaceStylesheet = (channel: string) => {
  let key: string | undefined;

  ipcRenderer.on(channel, (_event, css: unknown) => {
    if (typeof css !== "string") {
      return;
    }

    if (key !== undefined) {
      webFrame.removeInsertedCSS(key);
      key = undefined;
    }

    if (css !== "") {
      key = webFrame.insertCSS(css, { cssOrigin: "author" });
    }
  });
};

replaceStylesheet(GMAIL_CHANNELS.userStyles);
replaceStylesheet(GMAIL_CHANNELS.labelColors);
replaceStylesheet(GMAIL_CHANNELS.senderIcons);
// Main sends this to a compose window of its own alone, which hears nothing
// else, so a tab's page never watches and a window does nothing more.
// Before the document's setup its table is empty, so neither watches nor
// presses anything.
ipcRenderer.on(GMAIL_CHANNELS.watchSent, (_event, watch: unknown) => {
  stopWatchingSent?.();
  stopWatchingSent = undefined;

  if (watch === true) {
    stopWatchingSent = watchSentNotice(
      {
        root: document,
        isVisible: (element) => element.checkVisibility(),
        // A hidden window paints no frames, and main hides one as it sends
        // while it waits for the notice to go. Its visibility state is no
        // guide on Linux, so a timer races the frame everywhere.
        beforePaint: (look) => {
          let looked = false;
          const once = () => {
            if (!looked) {
              looked = true;
              look();
            }
          };

          requestAnimationFrame(once);
          setTimeout(once, HIDDEN_CHECK_MS);
        },
        afterGone: (look) => {
          setTimeout(look, UNDONE_SETTLE_MS);
        },
      },
      (notice) => {
        ipcRenderer.send(GMAIL_CHANNELS.sent, notice);
      }
    );
  }
});
ipcRenderer.on(GMAIL_CHANNELS.undoSent, () => {
  undoSent(document);
});
// A view's first, empty document is no page to ask about.
if (location.protocol !== "about:") {
  document.addEventListener("DOMContentLoaded", readTheme, { once: true });
  ipcRenderer.send(GMAIL_CHANNELS.sync);
}
