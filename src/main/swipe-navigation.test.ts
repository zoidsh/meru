import { describe, expect, it } from "vitest";

import { tabKey } from "#core/tabs.ts";
import type { TabKey } from "#core/tabs.ts";
import type { SwipeDirection } from "#platform/base-window.ts";
import type { Navigation } from "#platform/content-view.ts";

import { createSwipeNavigation } from "./swipe-navigation.ts";

const CALENDAR = { profileId: "p", tabId: "c1" };

const FRONT = "front";

const nameOf = (key?: TabKey) => (key ? tabKey(key) : FRONT);

const pageAt = (canGoBack: boolean, canGoForward: boolean): Navigation => ({
  canGoBack,
  canGoForward,
  loading: false,
});

const setup = ({
  pages,
  covered = [],
}: {
  /** Each page's history, by its tab's key or `front` for the main window's. */
  pages: Record<string, Navigation>;
  covered?: string[];
}) => {
  const moves: string[] = [];
  const mainListeners: ((direction: SwipeDirection) => void)[] = [];
  const ownListeners: ((key: TabKey, direction: SwipeDirection) => void)[] = [];

  createSwipeNavigation({
    mainWindow: {
      onSwipe: (listener) => {
        mainListeners.push(listener);
      },
    },
    ownWindows: {
      onSwipe: (listener) => {
        ownListeners.push(listener);
      },
    },
    views: {
      navigation: (key) => pages[nameOf(key)] ?? null,
      goBack: (key) => moves.push(`${nameOf(key)} back`),
      goForward: (key) => moves.push(`${nameOf(key)} forward`),
    },
    covered: (key) => covered.includes(nameOf(key)),
  });

  return {
    moves,
    swipeMain: (direction: SwipeDirection) => {
      for (const listener of mainListeners) {
        listener(direction);
      }
    },
    swipeOwn: (key: TabKey, direction: SwipeDirection) => {
      for (const listener of ownListeners) {
        listener(key, direction);
      }
    },
  };
};

describe(createSwipeNavigation, () => {
  it("takes the main window's front page back on a swipe left and forward on a swipe right, and does nothing on a swipe up or down", () => {
    const { moves, swipeMain } = setup({
      pages: { [FRONT]: pageAt(true, true) },
    });

    swipeMain("left");
    swipeMain("right");
    swipeMain("up");
    swipeMain("down");

    expect(moves).toStrictEqual([`${FRONT} back`, `${FRONT} forward`]);
  });

  it("takes the page of the tab whose own window was swiped over, leaving the main window's alone", () => {
    const { moves, swipeOwn } = setup({
      pages: {
        [FRONT]: pageAt(true, true),
        [tabKey(CALENDAR)]: pageAt(true, true),
      },
    });

    swipeOwn(CALENDAR, "left");
    swipeOwn(CALENDAR, "right");

    expect(moves).toStrictEqual([
      `${tabKey(CALENDAR)} back`,
      `${tabKey(CALENDAR)} forward`,
    ]);
  });

  it("does nothing toward the end of a page's history, in either window", () => {
    const { moves, swipeMain, swipeOwn } = setup({
      pages: {
        [FRONT]: pageAt(false, true),
        [tabKey(CALENDAR)]: pageAt(true, false),
      },
    });

    swipeMain("left");
    swipeOwn(CALENDAR, "right");
    swipeMain("right");
    swipeOwn(CALENDAR, "left");

    expect(moves).toStrictEqual([
      `${FRONT} forward`,
      `${tabKey(CALENDAR)} back`,
    ]);
  });

  it("does nothing where there is no page, or a card or menu lies over it", () => {
    const covered = setup({
      pages: {
        [FRONT]: pageAt(true, true),
        [tabKey(CALENDAR)]: pageAt(true, true),
      },
      covered: [FRONT, tabKey(CALENDAR)],
    });
    const pageless = setup({ pages: {} });

    covered.swipeMain("left");
    covered.swipeOwn(CALENDAR, "right");
    pageless.swipeMain("left");
    pageless.swipeOwn(CALENDAR, "right");

    expect([covered.moves, pageless.moves]).toStrictEqual([[], []]);
  });
});
