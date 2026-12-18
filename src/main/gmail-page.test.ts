import { describe, expect, it } from "vitest";

import type { SentNotice } from "#contract/gmail-channels.ts";
import { GMAIL_CHANNELS } from "#contract/gmail.ts";
import type { GmailFeatures, GmailHealth } from "#contract/gmail.ts";
import { CLIPPED_LINK_MAX } from "#core/clipped-messages.ts";
import {
  GMAIL_HASH_MAX_LENGTH,
  SEARCH_QUERY_MAX_LENGTH,
  searchHash,
} from "#core/gmail-hash.ts";
import { pageHooks } from "#core/gmail-hooks.ts";
import { gmailStylesheets } from "#core/gmail-stylesheets.ts";
import {
  GMAIL_FEATURES,
  HOOK_NAMES,
  gmailFeatures,
} from "#core/gmail-views.ts";
import { profileLabelColorsStylesheet } from "#core/label-colors.ts";
import { recordInto, silentLog } from "#core/log.fake.ts";
import { createInitialSettings } from "#core/settings.ts";
import { newProfile } from "#core/state.ts";
import type { State } from "#core/state.ts";
import type { TabKey } from "#core/tabs.ts";
import type { Ipc, IpcSender } from "#platform/ipc.ts";

import { serveGmailContract } from "./gmail-page.ts";
import { createProfiles } from "./profiles.ts";
import { createSenderRegistry } from "./senders.ts";
import { createSettingsStore } from "./settings.ts";

const GMAIL_ORIGIN = "https://mail.google.com";

const GMAIL_VIEW = 11;
const CALENDAR_VIEW = 12;
const CHILD_WINDOW = 13;
const CONVERSATION_WINDOW = 14;
const SHELL = 1;

const ON: GmailFeatures = {
  hideInboxFooter: true,
  hidePromoBanner: true,
  hideUpgradeButton: true,
  hideOutOfOfficeBanner: true,
  reverseConversation: true,
  moveAttachmentsToTop: false,
  showTrimmedContent: true,
  extendDarkTheme: true,
  showSenderIcons: false,
  loadClippedMessages: false,
  replyForwardInPopOut: false,
  openComposeInNewWindow: true,
};

const HEALTH: GmailHealth = {
  views: ["list"],
  hooks: {
    footer: "broken",
    promo: "absent",
    upgrade: "matched",
    conversation: "matched",
    attachments: "matched",
    trimmed: "matched",
    trimmedToggle: "matched",
    refresh: "matched",
    darkPane: "matched",
    darkPaneText: "matched",
    darkSubject: "matched",
    darkSender: "matched",
    darkCompose: "matched",
    darkReply: "matched",
    darkComposePills: "matched",
    darkComposeText: "matched",
    darkComposePaint: "matched",
    darkMessagePaint: "matched",
    darkPaneEdge: "matched",
    darkAttachmentTile: "matched",
    darkAttachmentText: "matched",
    editorCard: "matched",
    bodyCard: "matched",
    darkMenu: "matched",
    darkMenuText: "matched",
    darkMenuPaint: "matched",
    darkDialog: "matched",
    darkDialogText: "matched",
    sentNotice: "matched",
    sentUndo: "matched",
    sender: "matched",
    clipped: "matched",
    replyRow: "matched",
    unreadCount: "matched",
    composeButton: "matched",
    outOfOffice: "absent",
  },
  ms: 2,
};

const from = (
  webContentsId: number,
  overrides: Partial<IpcSender> = {}
): IpcSender => ({
  webContentsId,
  isMainFrame: true,
  origin: GMAIL_ORIGIN,
  ...overrides,
});

const setup = (
  userStyles: () => Promise<string> = () => Promise.resolve(""),
  labelColors: (profileId: string) => string = () => "",
  senderIcons?: { on: boolean; known: Set<string> },
  readFeatures?: () => GmailFeatures
) => {
  const listeners = new Map<
    string,
    (sender: IpcSender, payload: unknown) => void
  >();
  const sent: {
    to: number;
    channel: string;
    message: unknown;
    options: unknown;
  }[] = [];
  const logs: string[] = [];
  const reports: (TabKey & GmailHealth)[] = [];
  const counts: (TabKey & { webContentsId: number; text: string })[] = [];
  const themes: (TabKey & { dark: boolean })[] = [];
  const away: (TabKey & { webContentsId: number; on: boolean })[] = [];
  const refused: (string | undefined)[] = [];
  let features = ON;
  let watching = false;
  const waiting = new Set<number>();
  const notices: [number, SentNotice][] = [];
  const documents: number[] = [];
  const opened: string[] = [];
  const senders = createSenderRegistry();
  /** Views whose main frame is off Gmail's origin and has not shaken hands. */
  const offGmail = new Set<number>();

  senders.register(SHELL, { role: "shell" });
  const dropGmailView = senders.register(GMAIL_VIEW, {
    role: "content-view",
    profileId: "a",
    tabId: "gmail",
  });
  senders.register(CALENDAR_VIEW, {
    role: "content-view",
    profileId: "a",
    tabId: "c1",
  });
  senders.register(CHILD_WINDOW, {
    role: "child-window",
    profileId: "a",
    tabId: "gmail",
    openedAt: `${GMAIL_ORIGIN}/mail/u/0/popout?ver=1#cmid%3D1`,
  });
  senders.register(CONVERSATION_WINDOW, {
    role: "child-window",
    profileId: "a",
    tabId: "gmail",
    openedAt: `${GMAIL_ORIGIN}/mail/u/0/popout?ver=1&search=inbox&type=thread&th=%23thread-f%3A1&cvid=1`,
  });

  const ipc: Pick<Ipc, "on" | "send"> = {
    on: (channel, listener) => {
      listeners.set(channel, listener);
    },
    send: (to, channel, message, options) => {
      if (offGmail.has(to)) {
        return false;
      }

      sent.push({ to, channel, message, options });

      return true;
    },
  };

  const page = serveGmailContract({
    ipc,
    senders,
    isGmailTab: (key) => key.tabId === "gmail",
    gmailOrigin: GMAIL_ORIGIN,
    features: readFeatures ?? (() => features),
    userStyles,
    labelColors,
    // Stands for a stylesheet of the domains whose icon main has.
    senderIcons: {
      on: () => senderIcons?.on ?? false,
      stylesheet: (domains) =>
        domains.filter((domain) => senderIcons?.known.has(domain)).join(" "),
    },
    watchSent: (webContentsId) => watching || waiting.has(webContentsId),
    openLink: (url) => {
      opened.push(url);

      return Promise.resolve();
    },
    onSent: (webContentsId, notice) => notices.push([webContentsId, notice]),
    // As main's own: a window in view that waited is let go here.
    onComposeDocument: (webContentsId) => {
      documents.push(webContentsId);
      waiting.delete(webContentsId);
    },
    onHealth: (key, health) => reports.push({ ...key, ...health }),
    onUnreadCount: (webContentsId, key, text) =>
      counts.push({ webContentsId, ...key, text }),
    onGmailDark: (key, dark) => themes.push({ ...key, dark }),
    onOutOfOffice: (webContentsId, key, on) =>
      away.push({ webContentsId, ...key, on }),
    onRefused: (origin) => refused.push(origin),
    log: recordInto(logs, {
      profiles: () => [
        { id: "a", tabs: [{ id: "gmail", app: "gmail", url: "", title: "" }] },
      ],
    }),
  });

  const emit = (channel: string, sender: IpcSender, payload?: unknown) => {
    listeners.get(channel)?.(sender, payload);
  };

  return {
    page,
    sent,
    logs,
    reports,
    counts,
    reportCount: (sender: IpcSender, payload: unknown) =>
      emit(GMAIL_CHANNELS.unreadCount, sender, payload),
    themes,
    refused,
    senders,
    dropGmailView,
    leave: (webContentsId: number) => offGmail.add(webContentsId),
    shake: (sender: IpcSender) => emit(GMAIL_CHANNELS.sync, sender),
    report: (sender: IpcSender, payload: unknown) =>
      emit(GMAIL_CHANNELS.health, sender, payload),
    tellDark: (sender: IpcSender, payload: unknown) =>
      emit(GMAIL_CHANNELS.dark, sender, payload),
    away,
    tellOutOfOffice: (sender: IpcSender, payload: unknown) =>
      emit(GMAIL_CHANNELS.outOfOffice, sender, payload),
    reportDomains: (sender: IpcSender, payload: unknown) =>
      emit(GMAIL_CHANNELS.senderDomains, sender, payload),
    opened,
    clickLink: (sender: IpcSender, payload: unknown) =>
      emit(GMAIL_CHANNELS.clippedLink, sender, payload),
    setFeatures: (next: GmailFeatures) => {
      features = next;
    },
    notices,
    documents,
    tellSent: (sender: IpcSender, payload: unknown) =>
      emit(GMAIL_CHANNELS.sent, sender, payload),
    setWatching: (next: boolean) => {
      watching = next;
    },
    setWaiting: (webContentsId: number, waits: boolean) => {
      if (waits) {
        waiting.add(webContentsId);
      } else {
        waiting.delete(webContentsId);
      }
    },
  };
};

describe(serveGmailContract, () => {
  it("answers a Gmail view's handshake with its setup, the clipped frame's name in English among it, and the switches, for its main frame on Gmail's origin alone", () => {
    const contract = setup();

    contract.shake(from(GMAIL_VIEW));

    expect(contract.sent).toStrictEqual([
      {
        to: GMAIL_VIEW,
        channel: GMAIL_CHANNELS.setup,
        message: {
          stylesheets: gmailStylesheets(),
          hooks: pageHooks(),
          clippedTitle: "Entire message",
        },
        options: { mainFrameOrigin: GMAIL_ORIGIN },
      },
      {
        to: GMAIL_VIEW,
        channel: GMAIL_CHANNELS.features,
        message: ON,
        options: { mainFrameOrigin: GMAIL_ORIGIN },
      },
    ]);
  });

  it("sends each document that shakes hands its setup before its switches, and a change of the switches without one", () => {
    const contract = setup();

    contract.shake(from(GMAIL_VIEW));
    contract.shake(from(GMAIL_VIEW));
    contract.setFeatures({ ...ON, hideInboxFooter: false });
    contract.page.push();

    expect(contract.sent.map(({ channel }) => channel)).toStrictEqual([
      GMAIL_CHANNELS.setup,
      GMAIL_CHANNELS.features,
      GMAIL_CHANNELS.setup,
      GMAIL_CHANNELS.features,
      GMAIL_CHANNELS.features,
    ]);
  });

  it("refuses a handshake from anything but a Gmail view's main frame on Gmail's origin, logging only the origin", () => {
    const contract = setup();

    for (const sender of [
      from(CALENDAR_VIEW),
      from(SHELL),
      from(99),
      from(GMAIL_VIEW, { isMainFrame: false }),
      from(CALENDAR_VIEW, { origin: "https://calendar.google.com" }),
    ]) {
      contract.shake(sender);
    }

    expect(contract.sent).toStrictEqual([]);
    expect(contract.refused).toStrictEqual([
      GMAIL_ORIGIN,
      GMAIL_ORIGIN,
      GMAIL_ORIGIN,
      GMAIL_ORIGIN,
      "https://calendar.google.com",
    ]);
    expect(contract.logs).toContain(
      `gmail-message-refused message=handshake webContents=${CALENDAR_VIEW} frame=main origin=calendar.google.com`
    );
  });

  it("answers nothing, and says nothing, when a Gmail view's page is on another origin, as sign-in and error pages are", () => {
    const contract = setup();

    for (const origin of ["https://accounts.google.com", "null", undefined]) {
      contract.shake(from(GMAIL_VIEW, { origin }));
    }

    expect(contract.sent).toStrictEqual([]);
    expect(contract.refused).toStrictEqual([]);
    expect(contract.logs).toStrictEqual([]);
  });

  it("pushes a change of the switches to each page that shook hands", () => {
    const contract = setup();

    contract.shake(from(GMAIL_VIEW));
    contract.shake(from(CALENDAR_VIEW));
    contract.setFeatures({ ...ON, hideInboxFooter: false });
    contract.page.push();

    expect(
      contract.sent
        .filter(({ channel }) => channel === GMAIL_CHANNELS.features)
        .map(({ to, message }) => [to, message])
    ).toStrictEqual([
      [GMAIL_VIEW, ON],
      [GMAIL_VIEW, { ...ON, hideInboxFooter: false }],
    ]);
  });

  it("stops pushing to a view whose next document is off Gmail", () => {
    const contract = setup();

    contract.shake(from(GMAIL_VIEW));
    contract.shake(from(GMAIL_VIEW, { origin: "https://accounts.google.com" }));
    contract.page.push();

    expect(contract.sent).toHaveLength(2);
  });

  it("stops pushing to a view that is gone", () => {
    const contract = setup();

    contract.shake(from(GMAIL_VIEW));
    contract.dropGmailView();
    // A later view given the same id has not shaken hands.
    contract.senders.register(GMAIL_VIEW, {
      role: "content-view",
      profileId: "a",
      tabId: "gmail",
    });
    contract.page.push();

    expect(contract.sent).toHaveLength(2);
  });

  it("tells the profile's page that shook hands to catch up, its main frame on Gmail's origin alone", () => {
    const contract = setup();

    contract.page.catchUp("a");

    expect(contract.sent).toStrictEqual([]);

    contract.shake(from(GMAIL_VIEW));
    contract.shake(from(CALENDAR_VIEW));
    contract.page.catchUp("b");
    contract.page.catchUp("a");

    expect(contract.sent.slice(2)).toStrictEqual([
      {
        to: GMAIL_VIEW,
        channel: GMAIL_CHANNELS.catchUp,
        message: undefined,
        options: { mainFrameOrigin: GMAIL_ORIGIN },
      },
    ]);
  });

  it("tells no page to catch up once it left Gmail or is gone", () => {
    const left = setup();

    left.shake(from(GMAIL_VIEW));
    left.shake(from(GMAIL_VIEW, { origin: "https://accounts.google.com" }));
    left.page.catchUp("a");

    expect(left.sent).toHaveLength(2);

    const gone = setup();

    gone.shake(from(GMAIL_VIEW));
    gone.dropGmailView();
    gone.page.catchUp("a");

    expect(gone.sent).toHaveLength(2);
  });

  it("logs a page's health by hook names once per change, and tells it on", () => {
    const contract = setup();

    contract.shake(from(GMAIL_VIEW));
    contract.report(from(GMAIL_VIEW), HEALTH);
    contract.report(from(GMAIL_VIEW), { ...HEALTH, ms: 5 });
    contract.report(from(GMAIL_VIEW), {
      ...HEALTH,
      hooks: { ...HEALTH.hooks, footer: "matched", promo: "matched" },
    });

    expect(contract.logs).toStrictEqual([
      'gmail-hooks-checked tab="profile 1 tab 1 gmail" views=list broken=footer absent=promo ms=2',
      'gmail-hooks-checked tab="profile 1 tab 1 gmail" views=list ms=2',
    ]);
    expect(contract.reports.map((report) => report.hooks.footer)).toStrictEqual(
      ["broken", "matched"]
    );
  });

  it("names every absent hook in the log, however many there are", () => {
    const contract = setup();
    const absent = HOOK_NAMES.filter(
      (name) => name !== "unreadCount" && name !== "outOfOffice"
    );

    contract.shake(from(GMAIL_VIEW));
    contract.report(from(GMAIL_VIEW), {
      ...HEALTH,
      hooks: {
        ...Object.fromEntries(absent.map((name) => [name, "absent"])),
        unreadCount: "matched",
        outOfOffice: "matched",
      },
    });

    expect(absent.length).toBeGreaterThanOrEqual(20);
    expect(contract.logs).toStrictEqual([
      `gmail-hooks-checked tab="profile 1 tab 1 gmail" views=list absent=${absent.join("+")} ms=2`,
    ]);
  });

  it("logs a page's note of an unreadable theme once, as a change of its own", () => {
    const contract = setup();

    contract.shake(from(GMAIL_VIEW));
    contract.report(from(GMAIL_VIEW), HEALTH);
    contract.report(from(GMAIL_VIEW), { ...HEALTH, theme: "unreadable" });
    contract.report(from(GMAIL_VIEW), { ...HEALTH, theme: "unreadable" });

    expect(contract.logs).toStrictEqual([
      'gmail-hooks-checked tab="profile 1 tab 1 gmail" views=list broken=footer absent=promo ms=2',
      'gmail-hooks-checked tab="profile 1 tab 1 gmail" views=list broken=footer absent=promo theme=unreadable ms=2',
    ]);
  });

  it("never logs the unread count's or the out-of-office banner's hook as absent, which would say the inbox has no unread mail or no reply is on, and logs them as one report alike either way", () => {
    const contract = setup();

    contract.shake(from(GMAIL_VIEW));
    contract.report(from(GMAIL_VIEW), {
      ...HEALTH,
      hooks: { ...HEALTH.hooks, unreadCount: "absent", outOfOffice: "absent" },
    });
    contract.report(from(GMAIL_VIEW), {
      ...HEALTH,
      hooks: { ...HEALTH.hooks, outOfOffice: "matched" },
    });

    expect(contract.logs).toStrictEqual([
      'gmail-hooks-checked tab="profile 1 tab 1 gmail" views=list broken=footer absent=promo ms=2',
    ]);
  });

  it("refuses a report from a page that did not shake hands, from elsewhere, or malformed", () => {
    const contract = setup();

    contract.report(from(GMAIL_VIEW), HEALTH);
    contract.shake(from(GMAIL_VIEW));
    contract.report(from(CALENDAR_VIEW), HEALTH);
    contract.report(from(GMAIL_VIEW, { isMainFrame: false }), HEALTH);
    contract.report(from(GMAIL_VIEW), { ...HEALTH, address: "a@example.com" });
    contract.report(from(GMAIL_VIEW), "broken");

    expect(contract.reports).toStrictEqual([]);
    expect(
      contract.logs.filter((line) => line.startsWith("gmail-message-refused"))
    ).toHaveLength(5);
    // Nothing the page sent reaches the log.
    expect(
      contract.logs.filter((line) => line.includes("malformed"))
    ).toStrictEqual([
      "gmail-message-refused message=health-report reason=malformed",
      "gmail-message-refused message=health-report reason=malformed",
    ]);
  });

  it("takes Gmail's count beside Inbox from a Gmail tab's main frame on Gmail's origin alone, up to 32 characters, logging none of what was refused", () => {
    const contract = setup();
    const long = "1".repeat(33);

    contract.reportCount(from(GMAIL_VIEW), "1 : 2");
    contract.shake(from(GMAIL_VIEW));
    contract.reportCount(from(GMAIL_VIEW), "1 : 2");
    contract.reportCount(from(GMAIL_VIEW), "");
    contract.reportCount(from(GMAIL_VIEW), "1".repeat(32));
    contract.reportCount(from(GMAIL_VIEW, { isMainFrame: false }), "3 : 4");
    contract.reportCount(
      from(GMAIL_VIEW, { origin: "https://example.com" }),
      "3 : 4"
    );
    contract.reportCount(from(CALENDAR_VIEW), "3 : 4");
    contract.reportCount(from(CHILD_WINDOW), "3 : 4");
    contract.reportCount(from(CONVERSATION_WINDOW), "3 : 4");
    contract.reportCount(from(GMAIL_VIEW), long);
    contract.reportCount(from(GMAIL_VIEW), 3);

    expect(contract.counts).toStrictEqual([
      {
        webContentsId: GMAIL_VIEW,
        profileId: "a",
        tabId: "gmail",
        text: "1 : 2",
      },
      { webContentsId: GMAIL_VIEW, profileId: "a", tabId: "gmail", text: "" },
      {
        webContentsId: GMAIL_VIEW,
        profileId: "a",
        tabId: "gmail",
        text: "1".repeat(32),
      },
    ]);
    expect(
      contract.logs.filter((line) => line.startsWith("gmail-message-refused"))
    ).toStrictEqual([
      "gmail-message-refused message=unread-count webContents=11 frame=main origin=mail.google.com",
      "gmail-message-refused message=unread-count webContents=11 frame=sub origin=mail.google.com",
      'gmail-message-refused message=unread-count webContents=11 frame=main origin="another site"',
      "gmail-message-refused message=unread-count webContents=12 frame=main origin=mail.google.com",
      "gmail-message-refused message=unread-count webContents=13 frame=main origin=mail.google.com",
      "gmail-message-refused message=unread-count webContents=14 frame=main origin=mail.google.com",
      "gmail-message-refused message=unread-count reason=malformed",
      "gmail-message-refused message=unread-count reason=malformed",
    ]);
  });

  it("tells on what a Gmail tab's page that shook hands says of Gmail's theme, and refuses it from anything else or malformed", () => {
    const contract = setup();

    contract.tellDark(from(GMAIL_VIEW), true);
    contract.shake(from(GMAIL_VIEW));
    contract.tellDark(from(GMAIL_VIEW), true);
    contract.tellDark(from(GMAIL_VIEW), false);
    contract.tellDark(from(CALENDAR_VIEW), true);
    contract.tellDark(from(CHILD_WINDOW), true);
    contract.tellDark(from(GMAIL_VIEW, { isMainFrame: false }), true);
    contract.tellDark(from(GMAIL_VIEW), "dark");

    expect(contract.themes).toStrictEqual([
      { profileId: "a", tabId: "gmail", dark: true },
      { profileId: "a", tabId: "gmail", dark: false },
    ]);
    expect(
      contract.logs.filter((line) => line.startsWith("gmail-message-refused"))
    ).toStrictEqual([
      "gmail-message-refused message=theme webContents=11 frame=main origin=mail.google.com",
      "gmail-message-refused message=theme webContents=12 frame=main origin=mail.google.com",
      "gmail-message-refused message=theme webContents=13 frame=main origin=mail.google.com",
      "gmail-message-refused message=theme webContents=11 frame=sub origin=mail.google.com",
      "gmail-message-refused message=theme reason=malformed",
    ]);
  });

  it("tells on what a Gmail tab's page that shook hands says of the out-of-office banner, and refuses it from anything else or malformed", () => {
    const contract = setup();

    contract.tellOutOfOffice(from(GMAIL_VIEW), true);
    contract.shake(from(GMAIL_VIEW));
    contract.tellOutOfOffice(from(GMAIL_VIEW), true);
    contract.tellOutOfOffice(from(CALENDAR_VIEW), true);
    contract.tellOutOfOffice(from(CHILD_WINDOW), true);
    contract.tellOutOfOffice(from(GMAIL_VIEW, { isMainFrame: false }), true);
    contract.tellOutOfOffice(from(GMAIL_VIEW), "away");

    expect(contract.away).toStrictEqual([
      { webContentsId: GMAIL_VIEW, profileId: "a", tabId: "gmail", on: true },
    ]);
    expect(
      contract.logs.filter((line) => line.startsWith("gmail-message-refused"))
    ).toStrictEqual([
      "gmail-message-refused message=out-of-office webContents=11 frame=main origin=mail.google.com",
      "gmail-message-refused message=out-of-office webContents=12 frame=main origin=mail.google.com",
      "gmail-message-refused message=out-of-office webContents=13 frame=main origin=mail.google.com",
      "gmail-message-refused message=out-of-office webContents=11 frame=sub origin=mail.google.com",
      "gmail-message-refused message=out-of-office reason=malformed",
    ]);
  });

  it("tells no banner for a page it forgets, as it leaves Gmail or its view goes", () => {
    const contract = setup();

    contract.shake(from(GMAIL_VIEW));
    contract.tellOutOfOffice(from(GMAIL_VIEW), true);
    contract.shake(from(GMAIL_VIEW, { origin: "https://accounts.google.com" }));
    contract.shake(from(GMAIL_VIEW));
    contract.dropGmailView();

    expect(contract.away.map(({ on }) => on)).toStrictEqual([
      true,
      false,
      false,
    ]);
  });

  it("sends the profile's page that shook hands to a hash, its main frame on Gmail's origin alone", () => {
    const contract = setup();

    expect(contract.page.navigate("a", "#settings")).toBeFalsy();

    contract.shake(from(GMAIL_VIEW));
    contract.shake(from(CALENDAR_VIEW));

    expect(contract.page.navigate("b", "#settings")).toBeFalsy();
    expect(contract.page.navigate("a", "#search/%22x%22")).toBeTruthy();
    expect(contract.sent.slice(2)).toStrictEqual([
      {
        to: GMAIL_VIEW,
        channel: GMAIL_CHANNELS.navigate,
        message: "#search/%22x%22",
        options: { mainFrameOrigin: GMAIL_ORIGIN },
      },
    ]);
  });

  it("sends no page anything that is not a hash, nor a page that left Gmail or is gone", () => {
    const contract = setup();

    contract.shake(from(GMAIL_VIEW));

    expect(contract.page.navigate("a", "settings")).toBeFalsy();
    expect(
      contract.page.navigate("a", `#${"a".repeat(GMAIL_HASH_MAX_LENGTH)}`)
    ).toBeFalsy();

    contract.shake(from(GMAIL_VIEW, { origin: "https://accounts.google.com" }));

    expect(contract.page.navigate("a", "#settings")).toBeFalsy();

    const gone = setup();

    gone.shake(from(GMAIL_VIEW));
    gone.dropGmailView();

    expect(gone.page.navigate("a", "#settings")).toBeFalsy();
    expect([contract.sent.length, gone.sent.length]).toStrictEqual([2, 2]);
  });

  it("holds a profile's Gmail ready from its page's first health report after a handshake, until a new handshake, leaving Gmail or the page's end, telling of each change", () => {
    const contract = setup();
    let told = 0;
    const ready = () => [
      contract.page.isReady("a"),
      contract.page.isReady("b"),
    ];
    const seen: boolean[][] = [];

    contract.page.onReadyChange(() => {
      told += 1;
    });
    seen.push(ready());
    contract.report(from(GMAIL_VIEW), HEALTH);
    contract.shake(from(GMAIL_VIEW));
    seen.push(ready());
    contract.report(from(GMAIL_VIEW), { ...HEALTH, views: ["nope"] });
    contract.report(from(CALENDAR_VIEW), HEALTH);
    seen.push(ready());
    contract.report(from(GMAIL_VIEW), HEALTH);
    contract.report(from(GMAIL_VIEW), HEALTH);
    seen.push(ready());
    // A reload: ready again only once the new document reports.
    contract.shake(from(GMAIL_VIEW));
    seen.push(ready());
    contract.report(from(GMAIL_VIEW), HEALTH);
    seen.push(ready());
    contract.shake(from(GMAIL_VIEW, { origin: "https://accounts.google.com" }));
    seen.push(ready());
    contract.shake(from(GMAIL_VIEW));
    contract.report(from(GMAIL_VIEW), HEALTH);
    seen.push(ready());
    // Asleep or closed, its webContents goes.
    contract.dropGmailView();
    seen.push(ready());

    expect(seen).toStrictEqual([
      [false, false],
      [false, false],
      [false, false],
      [true, false],
      [false, false],
      [true, false],
      [false, false],
      [true, false],
      [false, false],
    ]);
    expect(told).toBe(6);
  });

  it("holds a profile's Gmail not ready once its tab's page failed to load or crashed, until a new document reports", () => {
    const contract = setup();
    let told = 0;
    const seen: boolean[] = [];

    contract.page.onReadyChange(() => {
      told += 1;
    });
    contract.shake(from(GMAIL_VIEW));
    contract.report(from(GMAIL_VIEW), HEALTH);
    contract.page.pageGone({ profileId: "a", tabId: "c1" });
    seen.push(contract.page.isReady("a"));
    contract.page.pageGone({ profileId: "a", tabId: "gmail" });
    seen.push(contract.page.isReady("a"));
    contract.shake(from(GMAIL_VIEW));
    seen.push(contract.page.isReady("a"));
    contract.report(from(GMAIL_VIEW), HEALTH);
    seen.push(contract.page.isReady("a"));

    expect([seen, told]).toStrictEqual([[true, false, false, true], 3]);
  });

  it("asks the profile's Gmail page for a compose window on its main frame on Gmail's origin, and no other profile's, nor a page gone", () => {
    const contract = setup();

    contract.shake(from(GMAIL_VIEW));
    contract.shake(from(CALENDAR_VIEW));
    contract.page.composeWindow("b");
    contract.page.composeWindow("a");

    expect(contract.sent.slice(2)).toStrictEqual([
      {
        to: GMAIL_VIEW,
        channel: GMAIL_CHANNELS.composeWindow,
        message: undefined,
        options: { mainFrameOrigin: GMAIL_ORIGIN },
      },
    ]);

    contract.dropGmailView();
    contract.page.composeWindow("a");

    expect(contract.sent).toHaveLength(3);
  });

  it("says no page took it when the page's frame left Gmail without shaking hands again", () => {
    // As for sign-in, which has no preload to shake hands from.
    const contract = setup();

    contract.shake(from(GMAIL_VIEW));
    contract.leave(GMAIL_VIEW);

    expect(contract.page.navigate("a", "#settings")).toBeFalsy();
    expect(contract.sent).toHaveLength(2);
  });

  it.each([
    "中".repeat(SEARCH_QUERY_MAX_LENGTH),
    '"'.repeat(SEARCH_QUERY_MAX_LENGTH),
  ])(
    "sends the search for the longest query %#, however it encodes",
    (query) => {
      const contract = setup();

      contract.shake(from(GMAIL_VIEW));

      expect(contract.page.navigate("a", searchHash(query))).toBeTruthy();
      expect(contract.sent.at(-1)?.message).toBe(searchHash(query));
    }
  );

  it("sends each document that shakes hands the user styles as read then", async () => {
    const files = ["a { color: red }", ""];
    const contract = setup(() => Promise.resolve(files.shift() ?? ""));

    contract.shake(from(GMAIL_VIEW));
    await expect
      .poll(() => contract.sent.map(({ channel }) => channel))
      .toStrictEqual([
        GMAIL_CHANNELS.setup,
        GMAIL_CHANNELS.features,
        GMAIL_CHANNELS.userStyles,
      ]);

    contract.shake(from(GMAIL_VIEW));
    await expect.poll(() => contract.sent).toHaveLength(6);

    expect(
      contract.sent
        .filter(({ channel }) => channel === GMAIL_CHANNELS.userStyles)
        .map(({ message, options }) => ({ message, options }))
    ).toStrictEqual([
      {
        message: "a { color: red }",
        options: { mainFrameOrigin: GMAIL_ORIGIN },
      },
      { message: "", options: { mainFrameOrigin: GMAIL_ORIGIN } },
    ]);
  });

  it("sends no user styles to a page gone or off Gmail by the time they are read, nor any it could not read", async () => {
    const read = Promise.withResolvers<string>();
    const contract = setup(() => read.promise);

    contract.shake(from(GMAIL_VIEW));
    contract.dropGmailView();
    read.resolve("a {}");
    await Promise.resolve();
    await Promise.resolve();

    expect(contract.sent).toHaveLength(2);

    const failing = setup(() => Promise.reject(new Error("EACCES /secret")));

    failing.shake(from(GMAIL_VIEW));
    await expect
      .poll(() => failing.logs)
      .toStrictEqual(["user-styles-read-failed"]);
    expect(failing.sent).toHaveLength(2);
  });
});

describe("label colors", () => {
  const WORK = { id: "w", label: "Work", color: "#d93025", textColor: "auto" };

  /**
   * The contract over a profiles store, wired as main wires them, the
   * store's `can` refusing label colors until `license`.
   */
  const setupColored = (granted: boolean) => {
    let licensed = granted;
    const saved: State[] = [];
    const initial: State = {
      version: 1,
      profiles: [
        { ...newProfile("a", "Default"), labelColors: [WORK] },
        newProfile("b", "Other"),
      ],
      selectedProfileId: "a",
    };
    const profiles = createProfiles({
      initial,
      save: (state) => {
        saved.push(state);

        return Promise.resolve();
      },
      newId: () => "new",
      profileName: (n) => `Profile ${n}`,
      clearSession: () => Promise.resolve(),
      removePartitionFolder: () => Promise.resolve("missing"),
      now: () => 0,
      log: silentLog,
      can: (capability) => licensed || capability !== "labelColors",
    });
    const contract = setup(undefined, (profileId) =>
      profileLabelColorsStylesheet(profiles.get(), profileId)
    );

    profiles.onChange(contract.page.pushLabelColors);

    return {
      ...contract,
      profiles,
      saved,
      initial,
      colors: () =>
        contract.sent
          .filter(({ channel }) => channel === GMAIL_CHANNELS.labelColors)
          .map(({ to, message, options }) => {
            expect([to, options]).toStrictEqual([
              GMAIL_VIEW,
              { mainFrameOrigin: GMAIL_ORIGIN },
            ]);

            return message as string;
          }),
      license: () => {
        licensed = true;
        profiles.recheck();
      },
    };
  };

  it("sends a page its profile's colors at its handshake, and each new document again", () => {
    const contract = setupColored(true);

    contract.shake(from(GMAIL_VIEW));
    contract.shake(from(GMAIL_VIEW));

    const sheet = profileLabelColorsStylesheet(contract.initial, "a");

    expect(sheet).toContain('[title="Work"]');
    expect(contract.colors()).toStrictEqual([sheet, sheet]);
  });

  it("sends the colors again when the list changes, nothing for another change, and an empty sheet once none is left", async () => {
    const contract = setupColored(true);

    contract.shake(from(GMAIL_VIEW));
    await contract.profiles.updateLabelColor("a", "w", { color: "#0b8043" });
    await contract.profiles.rename("a", "Home");
    await contract.profiles.addLabelColor("b");
    await contract.profiles.removeLabelColor("a", "w");

    const colors = contract.colors();

    expect(colors).toHaveLength(3);
    expect(colors[1]).toContain("#0b8043");
    expect(colors[2]).toBe("");
  });

  it("sends nothing on the free version, writes nothing, and sends the colors at once with a license", () => {
    const contract = setupColored(false);

    contract.shake(from(GMAIL_VIEW));

    expect(contract.colors()).toStrictEqual([]);

    contract.license();

    expect([contract.colors(), contract.saved]).toStrictEqual([
      [profileLabelColorsStylesheet(contract.initial, "a")],
      [],
    ]);
  });

  it("sends nothing to a page that left Gmail or is gone", async () => {
    const contract = setupColored(true);

    contract.shake(from(GMAIL_VIEW));
    contract.dropGmailView();
    await contract.profiles.updateLabelColor("a", "w", { color: "#0b8043" });

    expect(contract.colors()).toHaveLength(1);
  });
});

/** The contract with the sender icons on or off, main knowing no icon yet. */
const setupIcons = (on = true) => {
  const icons = { on, known: new Set<string>() };
  const contract = setup(undefined, undefined, icons);

  return {
    ...contract,
    icons,
    sheets: () =>
      contract.sent
        .filter(({ channel }) => channel === GMAIL_CHANNELS.senderIcons)
        .map(({ to, message, options }) => {
          expect([to, options]).toStrictEqual([
            GMAIL_VIEW,
            { mainFrameOrigin: GMAIL_ORIGIN },
          ]);

          return message;
        }),
  };
};

describe("sender icons", () => {
  it("answers a page's domains with the icons main has, then sends the sheet again only as icons arrive", () => {
    const contract = setupIcons();

    contract.icons.known.add("a.example");
    contract.shake(from(GMAIL_VIEW));
    contract.reportDomains(from(GMAIL_VIEW), ["a.example", "b.example"]);
    contract.reportDomains(from(GMAIL_VIEW), ["a.example", "b.example"]);
    contract.page.pushSenderIcons();
    contract.icons.known.add("b.example");
    contract.page.pushSenderIcons();

    expect(contract.sheets()).toStrictEqual([
      "a.example",
      "a.example b.example",
    ]);
  });

  it("keeps the domains a document showed before, latest first, and forgets them with a new document", () => {
    const contract = setupIcons();

    contract.icons.known = new Set(["a.example", "b.example", "c.example"]);
    contract.shake(from(GMAIL_VIEW));
    contract.reportDomains(from(GMAIL_VIEW), ["a.example", "b.example"]);
    contract.reportDomains(from(GMAIL_VIEW), ["c.example", "a.example"]);
    contract.shake(from(GMAIL_VIEW));
    contract.reportDomains(from(GMAIL_VIEW), ["c.example"]);

    expect(contract.sheets()).toStrictEqual([
      "a.example b.example",
      "c.example a.example b.example",
      "c.example",
    ]);
  });

  it("takes nothing while the setting is off, and sends an empty sheet to a page holding icons once it goes off", () => {
    const contract = setupIcons(false);

    contract.icons.known.add("a.example");
    contract.shake(from(GMAIL_VIEW));
    contract.reportDomains(from(GMAIL_VIEW), ["a.example"]);
    contract.page.pushSenderIcons();
    expect(contract.sheets()).toStrictEqual([]);

    contract.icons.on = true;
    contract.reportDomains(from(GMAIL_VIEW), ["a.example"]);
    contract.icons.on = false;
    contract.page.pushSenderIcons();
    contract.page.pushSenderIcons();
    // Back on, the page reports again before it holds anything.
    contract.icons.on = true;
    contract.page.pushSenderIcons();

    expect(contract.sheets()).toStrictEqual(["a.example", ""]);
  });

  it("refuses domains from anything but a Gmail tab's page that shook hands, and a list that is not one of host names, logging none of it", () => {
    const contract = setupIcons();

    contract.icons.known.add("a.example");
    contract.reportDomains(from(GMAIL_VIEW), ["a.example"]);
    contract.shake(from(GMAIL_VIEW));
    contract.reportDomains(from(CALENDAR_VIEW), ["a.example"]);
    contract.reportDomains(from(GMAIL_VIEW, { isMainFrame: false }), [
      "a.example",
    ]);
    contract.reportDomains(
      from(GMAIL_VIEW, { origin: "https://evil.example" }),
      ["a.example"]
    );
    contract.reportDomains(from(GMAIL_VIEW), ["ada@a.example"]);
    contract.reportDomains(from(GMAIL_VIEW), 'a.example"] *');
    contract.reportDomains(
      from(GMAIL_VIEW),
      Array.from({ length: 201 }, (_, index) => `d${index}.example`)
    );

    expect(contract.sheets()).toStrictEqual([]);
    expect(
      contract.logs.filter((line) => line.startsWith("gmail-message-refused"))
    ).toHaveLength(7);
    expect(contract.logs.join("\n")).not.toContain("a.example");
    expect(
      contract.logs.filter((line) => line.includes("malformed"))
    ).toStrictEqual(
      Array.from(
        { length: 3 },
        () => "gmail-message-refused message=sender-domains reason=malformed"
      )
    );
  });

  it("sends nothing to a page that left Gmail or is gone", () => {
    const contract = setupIcons();

    contract.shake(from(GMAIL_VIEW));
    contract.reportDomains(from(GMAIL_VIEW), ["a.example"]);
    contract.dropGmailView();
    contract.icons.known.add("a.example");
    contract.page.pushSenderIcons();

    expect(contract.sheets()).toStrictEqual([]);
  });
});

/** A Gmail tab's page that shook hands while clipped messages load. */
const clipping = () => {
  const contract = setup();

  contract.setFeatures({ ...ON, loadClippedMessages: true });
  contract.shake(from(GMAIL_VIEW));

  return contract;
};

describe("a link clicked in a clipped message", () => {
  it("opens in the default browser, a Google app's, Add another account's and Gmail's own alike, whatever its scheme a link leaves Meru by", async () => {
    const contract = clipping();
    const links = [
      "https://example.com/a?b=c",
      "https://docs.google.com/document/d/1/edit",
      "https://accounts.google.com/AddSession",
      `${GMAIL_ORIGIN}/mail/u/0/?view=cm&fs=1`,
      "http://example.com/",
      "mailto:someone@example.com",
    ];

    for (const link of links) {
      contract.clickLink(from(GMAIL_VIEW), link);
    }
    await Promise.resolve();

    expect(contract.opened).toStrictEqual(links);
  });

  it("opens nothing that is no link of the kind, too long, or from anything but a Gmail tab's page that shook hands, logging none of it", () => {
    const contract = clipping();
    const link = "https://example.com/secret";

    contract.clickLink(from(CALENDAR_VIEW), link);
    contract.clickLink(from(GMAIL_VIEW, { isMainFrame: false }), link);
    contract.clickLink(
      from(GMAIL_VIEW, { origin: "https://evil.example" }),
      link
    );
    contract.clickLink(from(CHILD_WINDOW), link);
    for (const payload of [
      "chrome://settings/",
      "file:///etc/passwd",
      `https://example.com/${"a".repeat(CLIPPED_LINK_MAX)}`,
      ["https://example.com/"],
      42,
      undefined,
    ]) {
      contract.clickLink(from(GMAIL_VIEW), payload);
    }

    expect(contract.opened).toStrictEqual([]);
    expect(
      contract.logs.filter((line) => line.startsWith("gmail-message-refused"))
    ).toHaveLength(10);
    expect(contract.logs.join("\n")).not.toContain("example.com/secret");
  });

  it("opens nothing once the setting is off", () => {
    const contract = clipping();

    contract.setFeatures(ON);
    contract.clickLink(from(GMAIL_VIEW), "https://example.com/");

    expect(contract.opened).toStrictEqual([]);
  });
});

/** What every document that shook hands on Gmail's origin gets first. */
const setupOf = (to: number) => ({
  to,
  channel: GMAIL_CHANNELS.setup,
  message: {
    stylesheets: gmailStylesheets(),
    hooks: pageHooks(),
    clippedTitle: "Entire message",
  },
  options: { mainFrameOrigin: GMAIL_ORIGIN },
});

/** The word to a window to watch for the sent notice, or to stop. */
const watchOf = (to: number, watch: boolean) => ({
  to,
  channel: GMAIL_CHANNELS.watchSent,
  message: watch,
  options: { mainFrameOrigin: GMAIL_ORIGIN },
});

describe("a compose window of its own", () => {
  it("gets only its setup at its handshake while the setting is off, and is refused nothing", () => {
    const contract = setup();

    contract.shake(from(CHILD_WINDOW));

    expect(contract.sent).toStrictEqual([setupOf(CHILD_WINDOW)]);
    expect(contract.refused).toStrictEqual([]);
  });

  it("is sent its setup and then told to watch at its handshake while the setting is on, and gets none of a tab's switches", () => {
    const contract = setup();

    contract.setWatching(true);
    contract.shake(from(CHILD_WINDOW));

    expect(contract.sent).toStrictEqual([
      setupOf(CHILD_WINDOW),
      watchOf(CHILD_WINDOW, true),
    ]);
  });

  it("is told to start and stop as the setting changes, while a tab is told nothing of it", () => {
    const contract = setup();

    contract.shake(from(GMAIL_VIEW));
    contract.shake(from(CHILD_WINDOW));
    contract.sent.length = 0;
    contract.setWatching(true);
    contract.page.pushWatch();
    contract.setWatching(false);
    contract.page.pushWatch();

    expect(contract.sent).toStrictEqual([
      watchOf(CHILD_WINDOW, true),
      watchOf(CHILD_WINDOW, false),
    ]);
  });

  it("tells of each new document on Gmail's origin before the word to watch, so a window let go there stops watching", () => {
    const contract = setup();

    contract.setWaiting(CHILD_WINDOW, true);
    contract.shake(from(CHILD_WINDOW));
    contract.setWaiting(CHILD_WINDOW, true);
    contract.shake(from(CHILD_WINDOW));
    contract.shake(
      from(CHILD_WINDOW, { origin: "https://accounts.google.com" })
    );
    contract.shake(from(CONVERSATION_WINDOW));
    contract.shake(from(GMAIL_VIEW));

    expect(contract.documents).toStrictEqual([CHILD_WINDOW, CHILD_WINDOW]);
    expect(
      contract.sent.filter((each) => each.to === CHILD_WINDOW)
    ).toStrictEqual([setupOf(CHILD_WINDOW), setupOf(CHILD_WINDOW)]);
  });

  it("is heard telling of the sent notice once it shook hands on Gmail's origin", () => {
    const contract = setup();

    contract.setWatching(true);
    contract.shake(from(CHILD_WINDOW));
    contract.tellSent(from(CHILD_WINDOW), "shown");
    contract.tellSent(from(CHILD_WINDOW), "gone");

    expect(contract.notices).toStrictEqual([
      [CHILD_WINDOW, "shown"],
      [CHILD_WINDOW, "gone"],
    ]);
  });

  it("refuses a sent notice from a tab, an unknown sender, a subframe, another origin or a window that never shook hands, logging it", () => {
    const contract = setup();

    contract.tellSent(from(CHILD_WINDOW), "shown");
    contract.shake(from(CHILD_WINDOW));
    contract.shake(from(GMAIL_VIEW));

    for (const sender of [
      from(GMAIL_VIEW),
      from(99),
      from(CHILD_WINDOW, { isMainFrame: false }),
      from(CHILD_WINDOW, { origin: "https://accounts.google.com" }),
    ]) {
      contract.tellSent(sender, "shown");
    }

    expect(contract.notices).toStrictEqual([]);
    expect(contract.refused).toHaveLength(5);
    expect(contract.logs).toContain(
      "gmail-message-refused message=sent-notice webContents=99 frame=main origin=mail.google.com"
    );
  });

  it("is told to press Gmail's Undo on its main frame on Gmail's origin, while a tab or a window that never shook hands is told nothing", () => {
    const contract = setup();

    contract.shake(from(GMAIL_VIEW));
    contract.sent.length = 0;
    contract.page.undo(CHILD_WINDOW);
    contract.shake(from(CHILD_WINDOW));
    contract.page.undo(GMAIL_VIEW);
    contract.page.undo(CHILD_WINDOW);

    expect(contract.sent).toStrictEqual([
      setupOf(CHILD_WINDOW),
      {
        to: CHILD_WINDOW,
        channel: GMAIL_CHANNELS.undoSent,
        message: undefined,
        options: { mainFrameOrigin: GMAIL_ORIGIN },
      },
    ]);
  });

  it("keeps a window that waits on its send watching as the setting goes off, and stops it once it no longer waits", () => {
    const contract = setup();

    contract.setWatching(true);
    contract.shake(from(CHILD_WINDOW));
    contract.setWaiting(CHILD_WINDOW, true);
    contract.setWatching(false);
    contract.page.pushWatch();

    expect(contract.sent).toStrictEqual([
      setupOf(CHILD_WINDOW),
      watchOf(CHILD_WINDOW, true),
    ]);

    contract.setWaiting(CHILD_WINDOW, false);
    contract.page.pushWatch();
    contract.page.pushWatch();

    expect(contract.sent).toStrictEqual([
      setupOf(CHILD_WINDOW),
      watchOf(CHILD_WINDOW, true),
      watchOf(CHILD_WINDOW, false),
    ]);
  });

  it("leaves a window opened for a conversation alone, so a reply sent there neither hides nor closes it", () => {
    const contract = setup();

    contract.setWatching(true);
    contract.shake(from(CONVERSATION_WINDOW));
    contract.page.pushWatch();
    contract.page.undo(CONVERSATION_WINDOW);
    contract.tellSent(from(CONVERSATION_WINDOW), "shown");

    expect(contract.sent).toStrictEqual([]);
    expect(contract.notices).toStrictEqual([]);
  });

  it("refuses a malformed notice without logging what it held", () => {
    const contract = setup();

    contract.shake(from(CHILD_WINDOW));
    contract.tellSent(from(CHILD_WINDOW), "sent to someone@example.com");

    expect(contract.notices).toStrictEqual([]);
    expect(contract.logs).toStrictEqual([
      "gmail-message-refused message=sent-notice reason=malformed",
    ]);
  });

  it("forgets a window whose page left Gmail, which is no news, and one destroyed", () => {
    const contract = setup();

    contract.setWatching(true);
    contract.shake(from(CHILD_WINDOW));
    contract.shake(
      from(CHILD_WINDOW, { origin: "https://accounts.google.com" })
    );
    contract.tellSent(
      from(CHILD_WINDOW, { origin: "https://accounts.google.com" }),
      "shown"
    );
    contract.sent.length = 0;
    contract.page.pushWatch();

    expect(contract.sent).toStrictEqual([]);
    expect(contract.refused).toStrictEqual(["https://accounts.google.com"]);
  });
});

/**
 * The contract over a settings store holding the switch on, wired as main
 * wires them, the store's `can` refusing Gmail's page settings until
 * licensed.
 */
const setupSwitch = (granted: boolean) => {
  let licensed = granted;
  const settings = createSettingsStore({
    initial: { ...createInitialSettings(), openComposeInNewWindow: true },
    save: () => Promise.resolve(),
    platform: "darwin",
    log: silentLog,
    can: (capability) => licensed || capability !== "gmailPageSettings",
  });
  const contract = setup(undefined, undefined, undefined, () =>
    gmailFeatures(settings.get)
  );

  for (const feature of GMAIL_FEATURES) {
    settings.onChange(feature, contract.page.push);
  }

  return {
    ...contract,
    settings,
    switched: () =>
      contract.sent
        .filter(({ channel }) => channel === GMAIL_CHANNELS.features)
        .map(
          ({ message }) => (message as GmailFeatures).openComposeInNewWindow
        ),
    setLicensed: (next: boolean) => {
      licensed = next;
      settings.recheck();
    },
  };
};

describe("Compose in a new window's switch", () => {
  it("reads off on the free version whatever is stored, and is not written there", async () => {
    const contract = setupSwitch(false);

    contract.shake(from(GMAIL_VIEW));

    await expect(
      contract.settings.update("openComposeInNewWindow", () => false)
    ).rejects.toThrow("needs Meru Pro");
    expect(contract.switched()).toStrictEqual([false]);
  });

  it("goes on in every open page at once with a license if stored on, off when it is lost, and follows a change with no new document", async () => {
    const contract = setupSwitch(false);

    contract.shake(from(GMAIL_VIEW));
    contract.setLicensed(true);
    contract.setLicensed(false);
    contract.setLicensed(true);
    await contract.settings.update("openComposeInNewWindow", () => false);

    expect(contract.switched()).toStrictEqual([
      false,
      true,
      false,
      true,
      false,
    ]);
    expect(
      contract.sent.filter(({ channel }) => channel === GMAIL_CHANNELS.setup)
    ).toHaveLength(1);
  });
});
