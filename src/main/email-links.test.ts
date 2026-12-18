import path from "node:path";

import { delay } from "es-toolkit";
import { describe, expect, it } from "vitest";

import { WINDOW_ICON } from "#core/app-identity.ts";
import { APPS } from "#core/apps.ts";
import type { Capability } from "#core/entitlement.ts";
import { recordInto, silentLog } from "#core/log.fake.ts";
import { readIncomingLink } from "#core/meru-link.ts";
import type { MeruLinkTarget } from "#core/meru-link.ts";
import type { Platform } from "#core/platform.ts";
import { newProfile } from "#core/state.ts";
import type { State } from "#core/state.ts";
import type { TabKey } from "#core/tabs.ts";
import type { WindowOpenAsk } from "#core/window-open.ts";
import type {
  SessionWindow,
  SessionWindowOptions,
} from "#platform/content-view.ts";

import type { AskProfile, LinkRefusal } from "./email-links.ts";
import {
  answerIncomingLink,
  chooseProfile,
  createComposeWindows,
  createIncomingLinks,
  MAX_WAITING_LINKS,
} from "./email-links.ts";

const LINK = "mailto:someone@example.com?subject=Hello";

const stateOf = (...profiles: State["profiles"]): State => ({
  version: 1,
  profiles,
  selectedProfileId: profiles[0]?.id ?? "",
});

const ONE = stateOf(newProfile("a", "Default"));
const THREE = stateOf(
  newProfile("a", "Default"),
  { ...newProfile("b", "Off"), disabled: true },
  newProfile("c", "Work"),
  newProfile("d", "Side")
);

/** Picks the profile at `answer` of those offered, none for `"cancel"`. */
const fakeQuestion = (answer: number | "cancel") => {
  const asked: (readonly string[])[] = [];
  const question: AskProfile = (profileIds) => {
    asked.push(profileIds);

    return Promise.resolve(
      answer === "cancel" ? undefined : profileIds[answer]
    );
  };

  return { question, asked };
};

/** Lets every queued turn and its awaits run. */
const settle = () => delay(0);

describe(chooseProfile, () => {
  it("takes the one profile without asking", async () => {
    const { question, asked } = fakeQuestion(0);

    await expect(chooseProfile(ONE, question)).resolves.toBe("a");
    expect(asked).toStrictEqual([]);
  });

  it("asks among the enabled profiles in the titlebar's order", async () => {
    const { question, asked } = fakeQuestion(1);

    await expect(chooseProfile(THREE, question)).resolves.toBe("c");
    expect(asked).toStrictEqual([["a", "c", "d"]]);
  });

  it("takes the one enabled profile without asking, a disabled one never offered", async () => {
    const { question, asked } = fakeQuestion(0);
    const oneOn = stateOf(newProfile("a", "Default"), {
      ...newProfile("b", "Off"),
      disabled: true,
    });

    await expect(chooseProfile(oneOn, question)).resolves.toBe("a");
    expect(asked).toStrictEqual([]);
  });

  it("chooses none on Cancel", async () => {
    const { question } = fakeQuestion("cancel");

    await expect(chooseProfile(THREE, question)).resolves.toBeUndefined();
  });
});

const answering = ({
  state = THREE,
  answer = 0,
  pro = ["incomingLinks", "messageLink"],
}: {
  state?: State;
  answer?: number | "cancel";
  pro?: readonly Capability[];
} = {}) => {
  const composed: [string, string][] = [];
  const opened: MeruLinkTarget[] = [];
  const logs: string[] = [];
  const toasts: LinkRefusal[] = [];
  const { question, asked } = fakeQuestion(answer);
  const answer_ = answerIncomingLink({
    can: (capability: Capability) => pro.includes(capability),
    read: (url) => readIncomingLink(url, APPS),
    state: () => state,
    ask: question,
    compose: (profileId, mailto) => {
      composed.push([profileId, mailto]);
    },
    open: (link) => {
      opened.push(link);

      return Promise.resolve();
    },
    refuse: (toast) => {
      toasts.push(toast);
    },
    log: recordInto(logs),
  });

  return {
    answer: answer_,
    composed,
    opened,
    logs,
    asked,
    toasts,
    refused: () => toasts.length,
  };
};

const MESSAGE =
  "meru://ana@example.com/message/FMfcgzQhVWzcNswCzNbqBmBjxGmZBbbV";
const GMAIL = "https://mail.google.com/mail/u/0/#starred";

describe(answerIncomingLink, () => {
  it("composes the link, whole, in the profile chosen", async () => {
    const { answer, composed } = answering({ answer: 2 });

    await answer(LINK);

    expect(composed).toStrictEqual([["d", LINK]]);
  });

  it("opens nothing on Cancel", async () => {
    const { answer, composed } = answering({ answer: "cancel" });

    await answer(LINK);

    expect(composed).toStrictEqual([]);
  });

  it("refuses without Meru Pro, once per link, asking nothing", async () => {
    const { answer, composed, asked, toasts } = answering({ pro: [] });

    await answer(LINK);
    await answer(LINK);

    expect(toasts).toStrictEqual(["email-links-pro", "email-links-pro"]);
    expect(composed).toStrictEqual([]);
    expect(asked).toStrictEqual([]);
  });

  it("drops any link it cannot act on, logging its scheme or site and why alone, and tells the person of one that names a page Meru does not open", async () => {
    const { answer, composed, opened, logs, toasts } = answering({ pro: [] });

    await answer("https://example.com/private?token=1");
    await answer(`mailto:a@example.com\nbcc:b@example.com`);
    await answer("meru://ana@example.com/settings");
    await answer("ftp://example.com/");
    await answer("meru://open?url=");
    await answer("https://mail.google.com/mail/logout?hl=en");
    await answer(
      "https://calendar.google.com/calendar/render?action=TEMPLATE&text=x"
    );

    expect(composed).toStrictEqual([]);
    expect(opened).toStrictEqual([]);
    // Before Meru Pro is asked, so a link that would open nothing never
    // offers an upgrade.
    expect(toasts).toStrictEqual([
      "link-refused",
      "link-refused",
      "link-refused",
    ]);
    expect(logs).toStrictEqual([
      'incoming-link-refused url="another site" reason=not-google-app',
      "incoming-link-refused url=mailto: reason=malformed",
      "incoming-link-refused url=meru: reason=route",
      "incoming-link-refused url=ftp: reason=scheme",
      "incoming-link-refused url=meru: reason=malformed",
      "incoming-link-refused url=mail.google.com reason=not-app-path",
      "incoming-link-refused url=calendar.google.com reason=not-app-path",
    ]);
  });

  it("hands a Meru link and a web link on, as read, asking nothing", async () => {
    const { answer, opened, asked } = answering();

    await answer(MESSAGE);
    await answer(GMAIL);

    expect(opened).toStrictEqual([
      {
        kind: "message",
        address: "ana@example.com",
        messageId: "FMfcgzQhVWzcNswCzNbqBmBjxGmZBbbV",
      },
      { kind: "open", url: GMAIL, web: true },
    ]);
    expect(asked).toStrictEqual([]);
  });

  it("refuses a Meru link without messageLink and a web link without incomingLinks, each with its own toast", async () => {
    const onlyIncoming = answering({ pro: ["incomingLinks"] });

    await onlyIncoming.answer(MESSAGE);
    await onlyIncoming.answer(GMAIL);

    expect(onlyIncoming.toasts).toStrictEqual(["meru-links-pro"]);
    expect(onlyIncoming.opened).toMatchObject([{ kind: "open", web: true }]);

    const onlyMessage = answering({ pro: ["messageLink"] });

    await onlyMessage.answer(MESSAGE);
    await onlyMessage.answer(GMAIL);
    await onlyMessage.answer(LINK);

    expect(onlyMessage.toasts).toStrictEqual([
      "web-links-pro",
      "email-links-pro",
    ]);
    expect(onlyMessage.opened).toMatchObject([{ kind: "message" }]);
  });
});

describe(createIncomingLinks, () => {
  it("holds links until it starts, then answers them in order", async () => {
    const incoming = createIncomingLinks({ log: () => false });
    const answered: string[] = [];

    incoming.receive("mailto:1");
    incoming.receive("mailto:2");
    await settle();
    expect(answered).toStrictEqual([]);

    incoming.start((url) => {
      answered.push(url);

      return Promise.resolve();
    });
    incoming.receive("mailto:3");
    await settle();

    expect(answered).toStrictEqual(["mailto:1", "mailto:2", "mailto:3"]);
  });

  it("answers one at a time, a later link waiting for the question before it", async () => {
    const incoming = createIncomingLinks({ log: () => false });
    const events: string[] = [];
    const first = Promise.withResolvers<undefined>();

    incoming.start(async (url) => {
      events.push(`start ${url}`);

      if (url === "mailto:1") {
        await first.promise;
      }

      events.push(`end ${url}`);
    });
    incoming.receive("mailto:1");
    incoming.receive("mailto:2");
    await settle();
    expect(events).toStrictEqual(["start mailto:1"]);

    first.resolve(undefined);
    await settle();

    expect(events).toStrictEqual([
      "start mailto:1",
      "end mailto:1",
      "start mailto:2",
      "end mailto:2",
    ]);
  });

  it("drops a link beyond ten waiting, logging only the count, and takes links again once they are answered", async () => {
    const logs: string[] = [];
    const incoming = createIncomingLinks({
      log: recordInto(logs),
    });
    const answered: string[] = [];
    const hold = Promise.withResolvers<undefined>();

    for (let index = 1; index <= MAX_WAITING_LINKS + 1; index += 1) {
      incoming.receive(`mailto:${index}`);
    }

    expect(logs).toStrictEqual(["incoming-link-dropped waiting=10"]);

    incoming.start(async (url) => {
      await hold.promise;
      answered.push(url);
    });
    incoming.receive("mailto:late");
    await settle();
    expect(logs).toHaveLength(2);
    expect(logs.join("\n")).not.toContain("mailto");

    hold.resolve(undefined);
    await settle();
    expect(answered).toStrictEqual(
      Array.from(
        { length: MAX_WAITING_LINKS },
        (_, index) => `mailto:${index + 1}`
      )
    );

    incoming.receive("mailto:after");
    await settle();
    expect(answered.at(-1)).toBe("mailto:after");
  });

  it("goes on after a link whose answer failed, logging no part of it", async () => {
    const logs: string[] = [];
    const incoming = createIncomingLinks({
      log: recordInto(logs),
    });
    const answered: string[] = [];

    incoming.start((url) => {
      if (url === "mailto:secret") {
        return Promise.reject(
          new Error("no window for mailto:ada@example.com?subject=Taxes")
        );
      }

      answered.push(url);

      return Promise.resolve();
    });
    incoming.receive("mailto:secret");
    incoming.receive("mailto:2");
    await settle();

    expect(answered).toStrictEqual(["mailto:2"]);
    expect(logs).toStrictEqual(["incoming-link-failed code=other"]);
  });
});

/** A key with Command held, as a window hears it. */
const commandKey = (name: string) => ({
  type: "keyDown",
  key: name,
  code: "",
  control: false,
  shift: false,
  alt: false,
  meta: true,
  isAutoRepeat: false,
});

const composing = (initial: State, platform: Platform = "linux") => {
  let state = initial;
  const opened: (SessionWindowOptions & { closed: boolean })[] = [];
  const prepared: string[] = [];
  const registered: [number, unknown][] = [];
  const routed: [TabKey, string, WindowOpenAsk?][] = [];
  const keys: string[] = [];
  const wheels: string[] = [];
  const windows = createComposeWindows({
    openWindow: (options): SessionWindow => {
      const window = { ...options, closed: false };

      opened.push(window);

      return {
        close: () => {
          window.closed = true;
        },
      };
    },
    prepareSession: (partition) => {
      prepared.push(partition);
    },
    windowOpening: {
      onWindowOpen: (key, url, asked) => {
        routed.push(asked ? [key, url, asked] : [key, url]);

        return "deny";
      },
      onChildNavigation: (key, url) => {
        routed.push([key, url]);

        return "allow";
      },
    },
    windowZoom: (profileId, url) =>
      profileId === "c" && url.startsWith("https://mail.google.com/")
        ? 1.25
        : 1,
    senders: {
      register: (id, identity) => {
        registered.push([id, identity]);

        return () => {};
      },
    },
    state: () => state,
    gmailHome: "https://mail.google.com/mail/u/0",
    background: false,
    platform,
    handleWindowKey: (input, from) => {
      keys.push(`${input.key} ${from}`);

      return input.key === "=";
    },
    onWheelZoom: (change, from) => {
      wheels.push(`${change} ${from}`);
    },
    onWindowNavigated: () => {
      wheels.push("navigated");
    },
    log: silentLog,
  });

  return {
    windows,
    opened,
    prepared,
    registered,
    routed,
    keys,
    wheels,
    setState: (next: State) => {
      state = next;
      windows.follow(next);
    },
  };
};

describe(createComposeWindows, () => {
  it("opens the compose address in the profile's readied session, routed as its Gmail tab", () => {
    const { windows, opened, prepared, registered, routed } = composing(THREE);

    windows.open("c", LINK);

    expect(prepared).toStrictEqual(["persist:c"]);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({
      partition: "persist:c",
      url: "https://mail.google.com/mail/u/0/?extsrc=mailto&url=mailto%3Asomeone%40example.com%3Fsubject%3DHello",
      background: false,
    });

    opened[0]?.onWindowOpen("https://example.com/", {
      disposition: "new-window",
      features: "",
    });
    opened[0]?.onChildNavigation("https://mail.google.com/mail/u/0/");
    opened[0]?.onWebContents(7, "child-window");

    const gmail = { profileId: "c", tabId: "gmail" };

    expect(routed).toStrictEqual([
      [
        gmail,
        "https://example.com/",
        { disposition: "new-window", features: "" },
      ],
      [gmail, "https://mail.google.com/mail/u/0/"],
    ]);
    expect(registered).toStrictEqual([[7, { role: "child-window", ...gmail }]]);
  });

  it("hands each key the window or one it opens hears to the menu's keys, each zoom of the wheel over one to zoom, with the web contents that heard it, and tells of each new document one loads", () => {
    const { windows, opened, keys, wheels } = composing(THREE);

    windows.open("c", LINK);
    opened[0]?.onWheelZoom("in", 7);
    opened[0]?.onWindowNavigated();

    expect([
      opened[0]?.onWindowKey(commandKey("="), 7),
      opened[0]?.onWindowKey(commandKey("a"), 8),
      keys,
      wheels,
    ]).toStrictEqual([true, false, ["= 7", "a 8"], ["in 7", "navigated"]]);
  });

  it("gives the window, and each it opens, Meru's icon on Linux, beside main's bundle, and none on macOS or Windows", () => {
    const icons = (["linux", "darwin", "win32"] as const).map((platform) => {
      const { windows, opened } = composing(THREE, platform);

      windows.open("c", LINK);

      return opened[0]?.windowIcon;
    });

    expect(icons).toStrictEqual([
      path.join(import.meta.dirname, WINDOW_ICON),
      undefined,
      undefined,
    ]);
  });

  it("opens the window and each it opens at the factor of the profile the link resolved to for where each is", () => {
    const { windows, opened } = composing(THREE);

    windows.open("c", LINK);

    expect([
      opened[0]?.childZoomFactor(opened[0].url),
      opened[0]?.childZoomFactor("https://example.com/"),
    ]).toStrictEqual([1.25, 1]);
  });

  it("registers the window and each pop-up it opens with the URL each was opened for, so a compose pop-out from it is known for one", () => {
    const { windows, opened, registered } = composing(THREE);
    const popout = "https://mail.google.com/mail/u/0/popout?ver=1#cmid%3D1";

    windows.open("c", LINK);
    opened[0]?.onWebContents(7, "child-window", opened[0].url);
    opened[0]?.onWebContents(8, "child-window", popout);

    expect(registered).toMatchObject([
      [7, { role: "child-window", openedAt: opened[0]?.url }],
      [8, { role: "child-window", openedAt: popout }],
    ]);
  });

  it("opens one for a sleeping profile, which keeps it", () => {
    const sleeping = stateOf(newProfile("a", "Default"), {
      ...newProfile("c", "Work"),
      asleep: true,
    });
    const { windows, opened, setState } = composing(sleeping);

    windows.open("c", LINK);
    setState(sleeping);

    expect(opened.map(({ closed }) => closed)).toStrictEqual([false]);
  });

  it("opens none for a profile gone or turned off", () => {
    const { windows, opened } = composing(THREE);

    windows.open("b", LINK);
    windows.open("z", LINK);

    expect(opened).toStrictEqual([]);
  });

  it("closes a profile's windows once it is removed or turned off, and no other's", () => {
    const { windows, opened, setState } = composing(THREE);

    windows.open("c", LINK);
    windows.open("d", LINK);
    windows.open("a", LINK);
    setState(stateOf(newProfile("a", "Default"), newProfile("d", "Side")));
    setState(
      stateOf(newProfile("a", "Default"), {
        ...newProfile("d", "Side"),
        disabled: true,
      })
    );

    expect(opened.map(({ closed }) => closed)).toStrictEqual([
      true,
      true,
      false,
    ]);
  });

  it("forgets a window that closed by itself", () => {
    const { windows, opened, setState } = composing(THREE);

    windows.open("c", LINK);
    opened[0]?.onClosed();
    setState(stateOf(newProfile("a", "Default")));

    expect(opened.map(({ closed }) => closed)).toStrictEqual([false]);
  });
});
