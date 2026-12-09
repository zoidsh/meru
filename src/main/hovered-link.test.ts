import { setImmediate as nextTurn } from "node:timers/promises";

import { describe, expect, it } from "vitest";

import type { ShownLink } from "#core/shown-link.ts";
import type { HoveredLink } from "#platform/hovered-link.ts";

import { createHoveredLink } from "./hovered-link.ts";
import type { SenderIdentity } from "./senders.ts";

const GMAIL = 1;
const POPOUT = 2;

const IDENTITIES: Record<number, SenderIdentity> = {
  [GMAIL]: { role: "content-view", profileId: "p", tabId: "gmail" },
  [POPOUT]: { role: "child-window", profileId: "p", tabId: "gmail" },
  10: { role: "shell" },
  11: { role: "settings" },
  12: { role: "overlay" },
};

const PAGE = "https://mail.google.com/mail/u/0/#inbox";
const ELSEWHERE = "https://example.com/elsewhere";
const SHOWN = { origin: "https://example.com", rest: "/elsewhere" };

/** Meru's feature over pages that record each pill drawn in them. */
const setUp = ({ refuse = false } = {}) => {
  const drawn: (ShownLink | undefined)[] = [];
  const darks: boolean[] = [];
  let dark = false;
  const hovered = createHoveredLink({
    identify: (id) => IDENTITIES[id],
    isDark: () => dark,
  });
  const hover = (webContentsId: number, targetUrl: string) => {
    const link: HoveredLink = {
      webContentsId,
      pageUrl: PAGE,
      targetUrl,
      draw: (pill, isDark) => {
        drawn.push(pill);
        darks.push(isDark);

        return refuse
          ? Promise.reject(new Error("Script failed to execute"))
          : Promise.resolve();
      },
    };

    hovered.follow(link);
  };

  const setDark = (value: boolean) => {
    dark = value;
  };

  return { drawn, darks, hover, setDark };
};

describe("a hovered link's URL", () => {
  it("shows where a link leads in a tab's page, and hides once off it", () => {
    const { drawn, hover } = setUp();

    hover(GMAIL, ELSEWHERE);
    hover(GMAIL, "");

    expect(drawn).toStrictEqual([SHOWN, undefined]);
  });

  it("draws in Meru's theme as it is at each hover", () => {
    const { darks, hover, setDark } = setUp();

    hover(GMAIL, ELSEWHERE);
    setDark(true);
    hover(GMAIL, ELSEWHERE);

    expect(darks).toStrictEqual([false, true]);
  });

  it("shows in a window a page opened", () => {
    const { drawn, hover } = setUp();

    hover(POPOUT, ELSEWHERE);

    expect(drawn).toStrictEqual([SHOWN]);
  });

  it("hides on a link that only moves within the page", () => {
    const { drawn, hover } = setUp();

    hover(GMAIL, ELSEWHERE);
    hover(GMAIL, "https://mail.google.com/mail/u/0/#sent");

    expect(drawn).toStrictEqual([SHOWN, undefined]);
  });

  it.each([10, 11, 12, 99])(
    "leaves Meru's own documents and unknown ones alone (%i)",
    (id) => {
      const { drawn, hover } = setUp();

      hover(id, ELSEWHERE);

      expect(drawn).toStrictEqual([]);
    }
  );

  it("goes on after a page refuses the script", async () => {
    const { drawn, hover } = setUp({ refuse: true });

    hover(GMAIL, ELSEWHERE);
    // A rejection left unhandled would fail the run here.
    await nextTurn();
    hover(GMAIL, "");

    expect(drawn).toStrictEqual([SHOWN, undefined]);
  });
});
