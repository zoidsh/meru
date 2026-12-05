import { delay } from "es-toolkit";
import { describe, expect, it } from "vitest";

import {
  AUTO_DARK_ROOT,
  popOutAutoDarkStylesheet,
} from "#core/gmail-stylesheets.ts";
import { recordedLog } from "#core/log.fake.ts";
import type { TabKey } from "#core/tabs.ts";
import type { PageDebuggers, PageEvent } from "#platform/page-debugger.ts";

import {
  AUTO_DARK_COMMAND,
  EMULATED_MEDIA_COMMAND,
  PREFERS_DARK,
  createDarkEmails,
} from "./dark-emails.ts";
import type { SenderIdentity } from "./senders.ts";

const GMAIL = "https://mail.google.com";
const INBOX = `${GMAIL}/mail/u/0/#inbox`;
const SIGN_IN = "https://accounts.google.com/v3/signin/identifier";

interface FakePage {
  url: string;
  listener?: (event: PageEvent) => void;
  attached: boolean;
  /** How many attaches succeeded. */
  attaches: number;
  /** Each document committed, with whether a debugger was attached then. */
  commits: { url: string; attached: boolean }[];
  commands: { method: string; params?: Record<string, unknown> }[];
  /** The sheets the current document holds, by key. */
  sheets: Map<string, string>;
  /** Another debugger holds it. */
  taken?: boolean;
  gone?: boolean;
}

/** Web contents as Electron's debugger and insertCSS treat them. */
const fakeDebuggers = () => {
  const pages = new Map<number, FakePage>();
  let nextKey = 0;
  const live = (id: number) => {
    const page = pages.get(id);

    if (!page || page.gone) {
      throw new Error("gone");
    }

    return page;
  };
  const debuggers: PageDebuggers = {
    watch: (id, listener) => {
      const page = pages.get(id);

      if (!page || page.gone) {
        return;
      }

      page.listener = listener;

      return () => {
        delete page.listener;
      };
    },
    attach: (id) => {
      const page = live(id);

      if (page.taken || page.attached) {
        throw new Error("Another debugger is already attached");
      }

      page.attached = true;
      page.attaches += 1;
    },
    sendCommand: async (id, method, params) => {
      await Promise.resolve();

      const page = live(id);

      if (!page.attached) {
        throw new Error("not attached");
      }

      page.commands.push({ method, ...(params && { params }) });

      return {};
    },
    detach: (id) => {
      const page = pages.get(id);

      if (page && !page.gone) {
        page.attached = false;
      }
    },
    insertCSS: async (id, css) => {
      const page = live(id);

      await Promise.resolve();

      nextKey += 1;
      page.sheets.set(`k${nextKey}`, css);

      return `k${nextKey}`;
    },
    removeInsertedCSS: async (id, key) => {
      await Promise.resolve();
      pages.get(id)?.sheets.delete(key);
    },
  };

  return {
    debuggers,
    add: (id: number, url = "about:blank") => {
      const page: FakePage = {
        url,
        attached: false,
        attaches: 0,
        commits: [],
        commands: [],
        sheets: new Map(),
      };

      pages.set(id, page);

      return page;
    },
    /** A navigation of the main frame that commits at `url`. */
    navigate: (id: number, url: string) => {
      const page = live(id);

      page.listener?.({ kind: "leaving", url });
      page.url = url;
      page.sheets.clear();
      page.commits.push({ url, attached: page.attached });
      page.listener?.({ kind: "navigated", url });
    },
    /** One that starts on Gmail and is redirected to `url` before committing. */
    redirect: (id: number, url: string) => {
      const page = live(id);

      page.listener?.({ kind: "leaving", url: INBOX });
      page.listener?.({ kind: "leaving", url });
      page.url = url;
      page.sheets.clear();
      page.commits.push({ url, attached: page.attached });
      page.listener?.({ kind: "navigated", url });
    },
    /** A navigation of the main frame toward `url` that has not committed. */
    leave: (id: number, url: string) => {
      live(id).listener?.({ kind: "leaving", url });
    },
    /** The page stopping loading, a navigation committed or not. */
    stop: (id: number) => {
      live(id).listener?.({ kind: "stopped" });
    },
    /** A navigation toward `url` that fails, and the error page it commits. */
    fail: (id: number, url: string) => {
      const page = live(id);

      page.listener?.({ kind: "leaving", url });
      page.url = url;
      page.sheets.clear();
      page.commits.push({ url, attached: page.attached });
      page.listener?.({ kind: "failed" });
    },
    /** The debugger let go by something else. */
    lose: (id: number) => {
      const page = live(id);

      page.attached = false;
      page.listener?.({ kind: "detached", reason: "render_process_gone" });
    },
    /** Whether the page is darkened now: attached with the override sent. */
    darkened: (id: number) => {
      const page = live(id);

      return (
        page.attached &&
        page.commands.some(
          ({ method, params }) =>
            method === AUTO_DARK_COMMAND && params?.enabled === true
        )
      );
    },
    sheets: (id: number) => [...live(id).sheets.values()],
    page: (id: number) => live(id),
  };
};

const TAB: TabKey = { profileId: "p1", tabId: "gmail" };
const CALENDAR: TabKey = { profileId: "p1", tabId: "calendar" };

const tab = (key: TabKey = TAB): SenderIdentity => ({
  role: "content-view",
  ...key,
});

const window = (openedAt: string, key: TabKey = TAB): SenderIdentity => ({
  role: "child-window",
  ...key,
  openedAt,
});

/** Lets every promise the fake answers settle. */
const settled = () => delay(0);

const setup = ({ on = true }: { on?: boolean } = {}) => {
  const fake = fakeDebuggers();
  const switchOn = { value: on };
  const { log, events, lines } = recordedLog();
  const darkEmails = createDarkEmails({
    debuggers: fake.debuggers,
    gmailOrigin: GMAIL,
    isGmailTab: (key) => key.tabId === "gmail",
    on: () => switchOn.value,
    log,
  });
  const setSwitch = (value: boolean) => {
    switchOn.value = value;
    darkEmails.follow();
  };

  return { fake, darkEmails, setSwitch, events, lines };
};

/** A Gmail tab's page on Gmail that has said Gmail is Dark. */
const darkTab = async (context: ReturnType<typeof setup>, id = 1) => {
  context.fake.add(id);
  context.darkEmails.track(id, tab());
  context.fake.navigate(id, INBOX);
  context.darkEmails.gmailDark(TAB, true);
  await settled();
};

describe(createDarkEmails, () => {
  it("attaches once a Gmail tab's page says Gmail is Dark, turns auto dark on and tells the page it prefers dark once, and keeps Gmail's own page light", async () => {
    const context = setup();
    const { fake, darkEmails } = context;

    fake.add(1);
    darkEmails.track(1, tab());
    fake.navigate(1, INBOX);
    await settled();

    // A light Gmail gets no debugger at all.
    expect(fake.page(1).attached).toBeFalsy();
    expect(fake.sheets(1)).toStrictEqual([]);

    darkEmails.gmailDark(TAB, true);
    await settled();

    expect(fake.darkened(1)).toBeTruthy();
    expect(fake.page(1).commands).toStrictEqual([
      { method: AUTO_DARK_COMMAND, params: { enabled: true } },
      { method: EMULATED_MEDIA_COMMAND, params: PREFERS_DARK },
    ]);
    expect(fake.sheets(1)).toStrictEqual([AUTO_DARK_ROOT]);
  });

  it("keeps the debugger across a reload and a move within Gmail, inserting the sheet into each new document and sending nothing again", async () => {
    const context = setup();
    const { fake, darkEmails } = context;

    await darkTab(context);
    fake.navigate(1, `${GMAIL}/mail/u/0/`);
    await settled();
    // The reloaded page's settled reading, which repeats what it said.
    darkEmails.gmailDark(TAB, true);
    fake.navigate(1, `${GMAIL}/mail/u/0/#inbox/abc`);
    await settled();

    expect(fake.page(1).attaches).toBe(1);
    expect(fake.page(1).commands).toHaveLength(2);
    expect(fake.sheets(1)).toStrictEqual([AUTO_DARK_ROOT]);
  });

  it("lets the debugger go as the page heads off Gmail's origin, by a navigation or a redirect, and attaches again back on Gmail", async () => {
    const context = setup();
    const { fake } = context;

    await darkTab(context);
    fake.navigate(1, SIGN_IN);
    await settled();

    expect(fake.page(1).attached).toBeFalsy();

    fake.navigate(1, INBOX);
    await settled();

    expect(fake.darkened(1)).toBeTruthy();
    expect(fake.page(1).attaches).toBe(2);
    expect(fake.sheets(1)).toStrictEqual([AUTO_DARK_ROOT]);

    // One that starts on Gmail and is redirected to sign-in.
    fake.redirect(1, SIGN_IN);
    await settled();

    expect(fake.page(1).commits).toStrictEqual([
      { url: INBOX, attached: false },
      { url: SIGN_IN, attached: false },
      { url: INBOX, attached: false },
      { url: SIGN_IN, attached: false },
    ]);
  });

  it("keeps a page heading off Gmail let go until it commits on Gmail again, whatever asks it to settle meanwhile", async () => {
    const context = setup();
    const { fake, darkEmails, setSwitch } = context;

    await darkTab(context);
    fake.leave(1, SIGN_IN);
    // The switch, a license recheck and the page's own report, before sign-in commits.
    setSwitch(true);
    darkEmails.follow();
    darkEmails.gmailDark(TAB, true);
    await settled();

    expect(fake.page(1).attached).toBeFalsy();

    fake.navigate(1, SIGN_IN);
    fake.stop(1);
    darkEmails.follow();
    darkEmails.gmailDark(TAB, true);
    await settled();

    expect(fake.page(1).attaches).toBe(1);
  });

  it("stays let go when an older navigation commits on Gmail while one to sign-in is on its way, so sign-in commits unattached", async () => {
    const context = setup();
    const { fake } = context;
    await darkTab(context);

    const page = fake.page(1);
    const { listener } = page;

    // Electron finishes a committing navigation after a newer one started.
    listener?.({ kind: "leaving", url: INBOX });
    listener?.({ kind: "leaving", url: SIGN_IN });
    listener?.({ kind: "navigated", url: INBOX });
    await settled();

    expect(page.attached).toBeFalsy();

    page.url = SIGN_IN;
    page.commits.push({ url: SIGN_IN, attached: page.attached });
    listener?.({ kind: "navigated", url: SIGN_IN });
    await settled();

    expect(page.commits.at(-1)).toStrictEqual({
      url: SIGN_IN,
      attached: false,
    });
    expect(page.attaches).toBe(1);
  });

  it("attaches again when a navigation off Gmail never commits, as a download's does", async () => {
    const context = setup();
    const { fake } = context;

    await darkTab(context);
    fake.leave(1, "https://example.com/report.pdf");
    await settled();

    expect(fake.page(1).attached).toBeFalsy();

    fake.stop(1);
    await settled();

    expect(fake.darkened(1)).toBeTruthy();
    expect(fake.page(1).attaches).toBe(2);
    expect(fake.sheets(1)).toStrictEqual([AUTO_DARK_ROOT]);
  });

  it("lets go on an error page, even one at Gmail's address, and attaches at the next document on Gmail", async () => {
    const context = setup();
    const { fake, darkEmails } = context;

    await darkTab(context);
    fake.fail(1, INBOX);
    fake.stop(1);
    darkEmails.follow();
    await settled();

    expect(fake.page(1).attached).toBeFalsy();

    fake.navigate(1, INBOX);
    await settled();

    expect(fake.darkened(1)).toBeTruthy();
  });

  it("removes a sheet whose key comes back after the switch went off and on, leaving the document one sheet", async () => {
    const context = setup();
    const { fake, darkEmails, setSwitch } = context;

    fake.add(1);
    darkEmails.track(1, tab());
    fake.navigate(1, INBOX);
    darkEmails.gmailDark(TAB, true);
    setSwitch(false);
    setSwitch(true);
    await settled();

    expect(fake.darkened(1)).toBeTruthy();
    expect(fake.sheets(1)).toStrictEqual([AUTO_DARK_ROOT]);
  });

  it("lets go when the page says Gmail is light, and attaches again when it says Dark", async () => {
    const context = setup();
    const { fake, darkEmails } = context;

    await darkTab(context);
    darkEmails.gmailDark(TAB, false);
    await settled();

    expect(fake.page(1).attached).toBeFalsy();
    expect(fake.sheets(1)).toStrictEqual([]);

    darkEmails.gmailDark(TAB, true);
    await settled();

    expect(fake.darkened(1)).toBeTruthy();
    expect(fake.sheets(1)).toStrictEqual([AUTO_DARK_ROOT]);
  });

  it("follows the switch off and on, removing the sheet and the override and putting both back", async () => {
    const context = setup();
    const { fake, setSwitch } = context;

    await darkTab(context);
    setSwitch(false);
    await settled();

    expect(fake.page(1).attached).toBeFalsy();
    expect(fake.sheets(1)).toStrictEqual([]);

    // A new document while off gets nothing.
    fake.navigate(1, INBOX);
    await settled();

    expect(fake.page(1).attached).toBeFalsy();

    setSwitch(true);
    await settled();

    expect(fake.darkened(1)).toBeTruthy();
    expect(fake.sheets(1)).toStrictEqual([AUTO_DARK_ROOT]);
  });

  it("attaches nothing while the switch reads off, as on the free version", async () => {
    const context = setup({ on: false });
    const { fake, darkEmails } = context;

    fake.add(1);
    darkEmails.track(1, tab());
    fake.navigate(1, INBOX);
    darkEmails.gmailDark(TAB, true);
    await settled();

    expect(fake.page(1).attaches).toBe(0);
    expect(fake.sheets(1)).toStrictEqual([]);
  });

  it("never attaches to another app's tab, nor to a Gmail tab's page off Gmail's origin", async () => {
    const context = setup();
    const { fake, darkEmails } = context;

    fake.add(2);
    darkEmails.track(2, tab(CALENDAR));
    fake.navigate(2, `${GMAIL}/mail/u/0/`);
    darkEmails.gmailDark(CALENDAR, true);
    fake.add(1);
    darkEmails.track(1, tab());
    fake.navigate(1, SIGN_IN);
    darkEmails.gmailDark(TAB, true);
    darkEmails.track(3, { role: "settings" });
    await settled();

    expect(fake.page(2).attaches).toBe(0);
    expect(fake.page(1).attaches).toBe(0);
  });

  it("logs an attach that fails and leaves the page be until its next document, which tries once more", async () => {
    const context = setup();
    const { fake, darkEmails, events } = context;

    fake.add(1).taken = true;
    darkEmails.track(1, tab());
    fake.navigate(1, INBOX);
    darkEmails.gmailDark(TAB, true);
    await settled();

    expect(fake.page(1).attaches).toBe(0);
    expect(fake.sheets(1)).toStrictEqual([]);
    expect(events.map(({ name }) => name)).toStrictEqual([
      "dark-emails-attach-failed",
    ]);

    fake.page(1).taken = false;
    fake.navigate(1, INBOX);
    await settled();

    expect(fake.darkened(1)).toBeTruthy();
  });

  it("logs a debugger that detaches by itself and attaches again only at the next document on Gmail", async () => {
    const context = setup();
    const { fake, lines } = context;

    await darkTab(context);
    fake.lose(1);
    await settled();

    expect(fake.page(1).attached).toBeFalsy();
    expect(lines).toStrictEqual([
      "dark-emails-detached webContents=1 reason=render_process_gone",
    ]);

    fake.navigate(1, INBOX);
    await settled();

    expect(fake.darkened(1)).toBeTruthy();
    expect(fake.page(1).attaches).toBe(2);
  });

  it("throws nothing and logs nothing when the view closes while it attaches", async () => {
    const context = setup();
    const { fake, darkEmails, events } = context;

    fake.add(1);
    darkEmails.track(1, tab());
    fake.navigate(1, INBOX);
    darkEmails.gmailDark(TAB, true);
    // Gone before the override's answer and the sheet's key come back.
    fake.page(1).gone = true;
    darkEmails.forget(1);
    await settled();

    expect(events).toStrictEqual([]);
    darkEmails.follow();
    darkEmails.gmailDark(TAB, true);
  });

  it("darkens a window the tab opens on Gmail with its own sheet only while the tab's Gmail is Dark, and decides it as the window loads", async () => {
    const context = setup();
    const { fake, darkEmails } = context;

    await darkTab(context);
    fake.add(5);
    darkEmails.track(5, window(`${GMAIL}/mail/u/0/popout?ver=1`));
    fake.navigate(5, `${GMAIL}/mail/u/0/popout?ver=1`);
    await settled();

    expect(fake.darkened(5)).toBeTruthy();
    expect(fake.sheets(5)).toStrictEqual([popOutAutoDarkStylesheet()]);

    // The tab turning light leaves the open window as it is until it loads.
    darkEmails.gmailDark(TAB, false);
    await settled();

    expect(fake.darkened(5)).toBeTruthy();

    fake.navigate(5, `${GMAIL}/mail/u/0/popout?ver=2`);
    await settled();

    expect(fake.page(5).attached).toBeFalsy();
    expect(fake.sheets(5)).toStrictEqual([]);
  });

  it("leaves a window opened while the tab's Gmail is light untouched, and Meru's own compose window follows its Gmail tab", async () => {
    const context = setup();
    const { fake, darkEmails } = context;

    fake.add(1);
    darkEmails.track(1, tab());
    fake.navigate(1, INBOX);
    fake.add(5);
    darkEmails.track(5, window(`${GMAIL}/mail/u/0/popout`));
    fake.navigate(5, `${GMAIL}/mail/u/0/popout`);
    await settled();

    expect(fake.page(5).attaches).toBe(0);

    darkEmails.gmailDark(TAB, true);
    fake.add(6);
    darkEmails.track(
      6,
      window(`${GMAIL}/mail/?extsrc=mailto&url=mailto%3Aa%40example.com`)
    );
    fake.navigate(6, `${GMAIL}/mail/?extsrc=mailto`);
    await settled();

    expect(fake.darkened(6)).toBeTruthy();
    expect(fake.sheets(6)).toStrictEqual([popOutAutoDarkStylesheet()]);
  });

  it("takes a window's darkening off with the switch and puts it back on, and never darkens one off Gmail's origin", async () => {
    const context = setup();
    const { fake, darkEmails, setSwitch } = context;

    await darkTab(context);
    fake.add(5);
    darkEmails.track(5, window(`${GMAIL}/mail/u/0/popout`));
    fake.navigate(5, `${GMAIL}/mail/u/0/popout`);
    fake.add(7);
    darkEmails.track(7, window("https://example.com/"));
    fake.navigate(7, "https://example.com/");
    await settled();

    setSwitch(false);
    await settled();

    expect(fake.page(5).attached).toBeFalsy();
    expect(fake.sheets(5)).toStrictEqual([]);

    setSwitch(true);
    await settled();

    expect(fake.darkened(5)).toBeTruthy();
    expect(fake.sheets(5)).toStrictEqual([popOutAutoDarkStylesheet()]);
    expect(fake.page(7).attaches).toBe(0);
  });

  it("leaves Gmail's print view, its View entire message and an attachment's window as Gmail draws them", async () => {
    const context = setup();
    const { fake, darkEmails } = context;
    const windows = [
      `${GMAIL}/mail/u/0/?ik=a1&view=pt&search=all&permthid=thread-f:1&simpl=msg-f:1`,
      `${GMAIL}/mail/u/0/?ui=2&ik=a1&view=lg&permmsgid=msg-a:r1`,
      `${GMAIL}/mail/u/0/popout?ver=1#attid%3D0.1`,
    ];

    await darkTab(context);

    for (const [index, url] of windows.entries()) {
      fake.add(10 + index);
      darkEmails.track(10 + index, window(url));
      fake.navigate(10 + index, url);
    }

    await settled();

    expect(
      windows.map((_url, index) => fake.page(10 + index).attaches)
    ).toStrictEqual([0, 0, 0]);
  });
});
