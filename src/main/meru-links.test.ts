import { describe, expect, it } from "vitest";

import { APPS } from "#core/apps.ts";
import type { App } from "#core/apps.ts";
import { recordInto } from "#core/log.fake.ts";
import type { MeruLinkTarget } from "#core/meru-link.ts";
import { newProfile } from "#core/state.ts";
import type { State } from "#core/state.ts";
import { routeWindowOpen, SIGN_IN_ORIGINS } from "#core/window-open.ts";
import type { WindowOpenRoute } from "#core/window-open.ts";

import { createMeruLinks } from "./meru-links.ts";

const ID = "FMfcgzQhVWzcNswCzNbqBmBjxGmZBbbV";
const INBOX = "https://mail.google.com/mail/u/0/#inbox";

const STATE: State = {
  version: 1,
  profiles: [newProfile("home", "Home"), newProfile("work", "Work")],
  selectedProfileId: "work",
};

const ADDRESSES: Record<string, string> = {
  home: "Ana@Example.com",
  work: "ana@work.example",
};

const setup = ({
  route,
}: {
  route?: (url: string) => WindowOpenRoute;
} = {}) => {
  const done: string[] = [];
  const logs: string[] = [];
  let reads = 0;
  const open = createMeruLinks({
    state: () => STATE,
    addressOf: (profileId) => ADDRESSES[profileId],
    addressesRead: () => {
      reads += 1;

      return Promise.resolve();
    },
    showInGmail: (profileId, hash) => {
      done.push(`gmail ${profileId} ${hash}`);

      return Promise.resolve();
    },
    route: (_profileId, url) =>
      route?.(url) ??
      routeWindowOpen(url, {
        signInOrigins: SIGN_IN_ORIGINS,
        apps: APPS,
        openerApp: "",
        opening: { openAppsInMeru: true, appsInDefaultBrowser: [] },
      }),
    // Only work, the selected profile, has a links tab, for Calendar.
    takeLink: (profileId, app, url) => {
      const has = profileId === "work" && app.id === "calendar";

      if (has) {
        done.push(`links tab ${profileId} ${app.id} ${url}`);
      }

      return has;
    },
    openTab: (profileId, app: App, url) => {
      done.push(`tab ${profileId} ${app.id} ${url}`);

      return Promise.resolve();
    },
    unknownAccount: () => {
      done.push("unknown account");
    },
    cannotOpen: () => {
      done.push("cannot open");
    },
    log: recordInto(logs),
  });

  return { open, done, logs, reads: () => reads };
};

const message = (address: string): MeruLinkTarget => ({
  kind: "message",
  address,
  messageId: ID,
});

describe(createMeruLinks, () => {
  it("shows a message in the Gmail of the profile signed in to its address, whatever its case, once the feeds are read", async () => {
    const { open, done, reads } = setup();

    await open(message("ana@example.com"));

    expect(done).toStrictEqual([`gmail home #inbox/${ID}`]);
    expect(reads()).toBe(1);
  });

  it("tells the person when no profile has the address, and opens nothing", async () => {
    const { open, done, logs } = setup();

    await open(message("someone@else.example"));

    expect(done).toStrictEqual(["unknown account"]);
    expect(logs).toStrictEqual(["meru-link-refused reason=unknown-account"]);
  });

  it("opens a view of Gmail in the selected profile's tab when the link names no address, waiting for no feed", async () => {
    const { open, done, reads } = setup();

    await open({ kind: "open", url: INBOX, web: true });

    expect(done).toStrictEqual([`tab work gmail ${INBOX}`]);
    expect(reads()).toBe(0);
  });

  it("sends a page of an app to the links tab of the profile the link resolves to, else opens a tab there", async () => {
    const { open, done } = setup();
    const event = "https://calendar.google.com/calendar/r/eventedit/1";

    await open({
      kind: "open",
      url: event,
      web: false,
      address: "ana@example.com",
    });
    await open({ kind: "open", url: event, web: true });

    expect(done).toStrictEqual([
      `tab home calendar ${event}`,
      `links tab work calendar ${event}`,
    ]);
  });

  it("opens it in the profile the address names", async () => {
    const { open, done } = setup();

    await open({
      kind: "open",
      url: INBOX,
      web: false,
      address: "ana@example.com",
    });

    expect(done).toStrictEqual([`tab home gmail ${INBOX}`]);
  });

  it("opens another app's page in a tab of that app, in the profile the address names", async () => {
    const { open, done } = setup();
    const event = "https://calendar.google.com/calendar/event?eid=abc123";

    await open({
      kind: "open",
      url: event,
      web: false,
      address: "ana@example.com",
    });

    expect(done).toStrictEqual([`tab home calendar ${event}`]);
  });

  it("opens nothing, saying so, for an app the person sends to the default browser, which may be Meru itself", async () => {
    const { open, done, logs } = setup({
      route: (url) =>
        routeWindowOpen(url, {
          signInOrigins: SIGN_IN_ORIGINS,
          apps: APPS,
          openerApp: "",
          opening: { openAppsInMeru: true, appsInDefaultBrowser: ["calendar"] },
        }),
    });

    await open({
      kind: "open",
      url: "https://calendar.google.com/calendar/r/week",
      web: true,
    });

    expect(done).toStrictEqual(["cannot open"]);
    expect(logs).toStrictEqual([
      "meru-link-refused reason=system-browser url=calendar.google.com",
    ]);
  });

  it.each([
    // The default browser may be Meru itself.
    [{ kind: "system-browser", url: INBOX }, "system-browser"],
    [{ kind: "add-profile" }, "add-profile"],
    [{ kind: "child-window" }, "child-window"],
    [{ kind: "download" }, "download"],
    [{ kind: "deny" }, "deny"],
  ] as const)(
    "never follows a %o route from outside, saying so: no browser, profile, window or download",
    async (route, reason) => {
      const { open, done, logs } = setup({ route: () => route });

      await open({ kind: "open", url: INBOX, web: true });

      expect(done).toStrictEqual(["cannot open"]);
      expect(logs).toStrictEqual([
        `meru-link-refused reason=${reason} url=mail.google.com`,
      ]);
    }
  );
});
