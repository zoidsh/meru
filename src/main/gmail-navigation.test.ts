import { describe, expect, it } from "vitest";

import { COMPOSE_HASH } from "#core/gmail-hash.ts";

import { createGmailNavigation } from "./gmail-navigation.ts";

const setup = (pageIsUp: boolean, composeInWindow = false) => {
  const calls: string[] = [];
  const navigate = createGmailNavigation({
    send: (profileId, hash) => {
      calls.push(`send ${profileId} ${hash}`);

      return pageIsUp;
    },
    composeWindow: (profileId) => {
      calls.push(`compose window ${profileId}`);
    },
    composeInWindow: () => composeInWindow,
    jumpTo: (profileId) => {
      calls.push(`jump ${profileId}`);

      return Promise.resolve();
    },
    openMessage: (profileId, url) => {
      calls.push(`open ${profileId} ${url}`);

      return Promise.resolve();
    },
    reveal: (profileId) => {
      calls.push(`reveal ${profileId}`);
    },
    home: (profileId) =>
      profileId === "p2"
        ? "https://mail.google.com/mail/u/0/d/delegated"
        : "https://mail.google.com/mail/u/0",
  });

  return { calls, navigate };
};

describe(createGmailNavigation, () => {
  it("moves the page that is up by its hash, then shows it and the window", async () => {
    const { calls, navigate } = setup(true);

    await navigate("p1", "#search/%22x%22");

    expect(calls).toStrictEqual([
      "send p1 #search/%22x%22",
      "jump p1",
      "reveal p1",
    ]);
  });

  it("loads Gmail's home at the hash in a tab with no page up, then shows the window", async () => {
    const { calls, navigate } = setup(false);

    await navigate("p1", "#settings");

    expect(calls).toStrictEqual([
      "send p1 #settings",
      "open p1 https://mail.google.com/mail/u/0#settings",
      "reveal p1",
    ]);

    await navigate("p2", "#settings");

    expect(calls.slice(3)).toStrictEqual([
      "send p2 #settings",
      "open p2 https://mail.google.com/mail/u/0/d/delegated#settings",
      "reveal p2",
    ]);
  });

  it("sends the page to compose while Compose in a new window is off", async () => {
    const { calls, navigate } = setup(true);

    await navigate("p1", COMPOSE_HASH);

    expect(calls).toStrictEqual(["send p1 #compose", "jump p1", "reveal p1"]);
  });

  it("asks the page for Gmail's pop-out while Compose in a new window is on, once its tab and window show, and never sends it to compose", async () => {
    const { calls, navigate } = setup(true, true);

    await navigate("p1", COMPOSE_HASH);
    await navigate("p1", "#settings");

    expect(calls).toStrictEqual([
      "jump p1",
      "reveal p1",
      "compose window p1",
      "send p1 #settings",
      "jump p1",
      "reveal p1",
    ]);
  });
});
