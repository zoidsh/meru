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
const CALENDAR = "https://calendar.google.com/calendar/r/week";

const STATE: State = {
  version: 1,
  profiles: [
    newProfile("home", "Home"),
    newProfile("work", "Work"),
    { ...newProfile("off", "Old"), disabled: true },
  ],
  selectedProfileId: "work",
};

const ADDRESSES: Record<string, string> = {
  home: "Ana@Example.com",
  work: "ana@work.example",
  off: "old@example.com",
};

const setup = ({
  state = STATE,
  route,
  opening = { openAppsInMeru: true, appsInDefaultBrowser: [] },
}: {
  state?: State;
  route?: (url: string) => WindowOpenRoute;
  opening?: { openAppsInMeru: boolean; appsInDefaultBrowser: string[] };
} = {}) => {
  const done: string[] = [];
  const logs: string[] = [];
  let reads = 0;
  const open = createMeruLinks({
    state: () => state,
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
        opening,
      }),
    openTab: (profileId, app: App, url) => {
      done.push(`tab ${profileId} ${app.id} ${url}`);

      return Promise.resolve();
    },
    openInBrowser: (url) => {
      done.push(`browser ${url}`);

      return Promise.resolve();
    },
    unknownAccount: () => {
      done.push("unknown account");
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

  it("tells the person when no profile is signed in to the address, and opens nothing", async () => {
    const { open, done, logs } = setup();

    await open(message("someone@else.example"));

    expect(done).toStrictEqual(["unknown account"]);
    expect(logs).toStrictEqual(["meru-link-refused reason=unknown-account"]);
  });

  it("shows nothing for a profile turned off, as a notification's click", async () => {
    const { open, done } = setup();

    await open(message("old@example.com"));

    expect(done).toStrictEqual([]);
  });

  it("opens a Google URL in a tab of the selected profile when the link names no address, waiting for no feed", async () => {
    const { open, done, reads } = setup();

    await open({ kind: "open", url: CALENDAR, web: true });

    expect(done).toStrictEqual([`tab work calendar ${CALENDAR}`]);
    expect(reads()).toBe(0);
  });

  it("opens it in the profile the address names", async () => {
    const { open, done } = setup();

    await open({
      kind: "open",
      url: CALENDAR,
      web: false,
      address: "ana@example.com",
    });

    expect(done).toStrictEqual([`tab home calendar ${CALENDAR}`]);
  });

  it("sends an app the profile opens in the default browser there, through the guard that holds it while Meru is the browser", async () => {
    const { open, done } = setup({
      opening: { openAppsInMeru: true, appsInDefaultBrowser: ["calendar"] },
    });

    await open({ kind: "open", url: CALENDAR, web: true });

    expect(done).toStrictEqual([`browser ${CALENDAR}`]);
  });

  it.each([
    [{ kind: "add-profile" }, "add-profile"],
    [{ kind: "child-window" }, "child-window"],
    [{ kind: "download" }, "download"],
    [{ kind: "deny" }, "deny"],
  ] as const)(
    "never follows a %o route from outside: no profile, window or download",
    async (route, reason) => {
      const { open, done, logs } = setup({ route: () => route });

      await open({ kind: "open", url: CALENDAR, web: true });

      expect(done).toStrictEqual([]);
      expect(logs).toStrictEqual([
        `meru-link-refused reason=${reason} url=calendar.google.com`,
      ]);
    }
  );

  it("does nothing when no profile is selected to open in", async () => {
    const { open, done } = setup({
      state: { ...STATE, selectedProfileId: "removed" },
    });

    await open({ kind: "open", url: CALENDAR, web: true });

    expect(done).toStrictEqual([]);
  });
});
