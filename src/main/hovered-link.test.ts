import { setImmediate as nextTurn } from "node:timers/promises";

import { describe, expect, it } from "vitest";

import type { HoveredLinkPill } from "#core/hovered-link.ts";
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

/** Meru's feature over pages that record each pill drawn in them. */
const setUp = ({ dark = false, refuse = false } = {}) => {
  const drawn: (HoveredLinkPill | undefined)[] = [];
  const hovered = createHoveredLink({
    identify: (id) => IDENTITIES[id],
    isDark: () => dark,
  });
  const hover = (webContentsId: number, targetUrl: string) => {
    const link: HoveredLink = {
      webContentsId,
      pageUrl: PAGE,
      targetUrl,
      draw: (pill) => {
        drawn.push(pill);

        return refuse
          ? Promise.reject(new Error("Script failed to execute"))
          : Promise.resolve();
      },
    };

    hovered.follow(link);
  };

  return { drawn, hover };
};

describe("a hovered link's URL", () => {
  it("shows where a link leads in a tab's page, and hides once off it", () => {
    const { drawn, hover } = setUp();

    hover(GMAIL, ELSEWHERE);
    hover(GMAIL, "");

    expect(drawn).toStrictEqual([{ text: ELSEWHERE, dark: false }, undefined]);
  });

  it("shows in a window a page opened, in Meru's dark theme", () => {
    const { drawn, hover } = setUp({ dark: true });

    hover(POPOUT, ELSEWHERE);

    expect(drawn).toStrictEqual([{ text: ELSEWHERE, dark: true }]);
  });

  it("hides on a link that only moves within the page", () => {
    const { drawn, hover } = setUp();

    hover(GMAIL, ELSEWHERE);
    hover(GMAIL, "https://mail.google.com/mail/u/0/#sent");

    expect(drawn).toStrictEqual([{ text: ELSEWHERE, dark: false }, undefined]);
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

    expect(drawn).toStrictEqual([{ text: ELSEWHERE, dark: false }, undefined]);
  });
});
