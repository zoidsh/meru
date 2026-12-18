import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import type { ScrollEdge } from "#core/scroll-edge.ts";
import {
  decideSwipeStart,
  recognizeSwipe,
  SWIPE_START,
  SWIPE_TUNING,
} from "#core/swipe-gesture.ts";
import type { SwipeGestureDirection, SwipePage } from "#core/swipe-gesture.ts";
import type { TabKey } from "#core/tabs.ts";
import type { Rectangle } from "#core/window-bounds.ts";
import type { Navigation } from "#platform/content-view.ts";
import type {
  SwipeAnswer,
  SwipeCandidate,
  SwipeGestures,
  SwipeHandlers,
} from "#platform/swipe-gesture.ts";

export interface TwoFingerSwipeDeps {
  gestures: SwipeGestures;
  /** The id of Meru's window whose content view `handle` names, if any. */
  windowIdOf: (handle: Buffer) => number | undefined;
  mainWindowId: () => number;
  /** The tab whose own window has that id, if it is one. */
  ownWindowTab: (windowId: number) => TabKey | undefined;
  /** The page shown at `point` in the window's content, if any. */
  pageAt: (
    windowId: number,
    point: { x: number; y: number }
  ) => SwipePage<TabKey> | undefined;
  /** The tab whose page is that web contents, while it is. */
  tabOfPage: (id: number) => TabKey | undefined;
  /**
   * Whether a card or menu lies over the page of the tab `key` names, or of
   * the main window's, which the swipe then leaves alone.
   */
  covered: (key?: TabKey) => boolean;
  /** Meru's views over the page that leave the rest of it free, in the same window. */
  overlays: (key?: TabKey) => readonly Rectangle[];
  views: {
    navigation: (key?: TabKey) => Navigation | null;
    goBack: (key?: TabKey) => void;
    goForward: (key?: TabKey) => void;
  };
  edge: (id: number) => ScrollEdge;
  log: Log;
}

/**
 * The two-finger swipe: each early scroll event of a gesture is summed until
 * it is a sideways swipe or a scroll; a swipe is answered at once with the
 * page under the pointer, which AppKit then tracks, or refused and left to
 * the page. A swipe released past AppKit's commit point takes that page back
 * or forward as the titlebar's buttons do, if it is still there. Nothing
 * is watched until it is enabled.
 */
export const createTwoFingerSwipe = ({
  gestures,
  windowIdOf,
  mainWindowId,
  ownWindowTab,
  pageAt,
  tabOfPage,
  covered,
  overlays,
  views,
  edge,
  log,
}: TwoFingerSwipeDeps) => {
  let gesture: number | undefined;
  let accumulator = SWIPE_START;
  /** The page the last tracked swipe acts on, until its end. */
  let tracked: { id: number; afterSettling: boolean } | undefined;

  const decide = (
    candidate: SwipeCandidate,
    direction: SwipeGestureDirection
  ): SwipeAnswer => {
    const windowId = windowIdOf(candidate.window);
    const own = windowId === undefined ? undefined : ownWindowTab(windowId);
    const takesSwipes =
      windowId !== undefined &&
      (windowId === mainWindowId() || own !== undefined);
    const pointer = { x: candidate.x, y: candidate.y };
    const decision = decideSwipeStart({
      direction,
      takesSwipes,
      page:
        takesSwipes && windowId !== undefined
          ? pageAt(windowId, pointer)
          : undefined,
      pointer,
      covered: takesSwipes && covered(own),
      overlays: takesSwipes ? overlays(own) : [],
      navigation: views.navigation,
      edge,
    });

    if ("refusal" in decision) {
      return "refuse";
    }

    const { id, bounds } = decision.page;

    tracked = { id, afterSettling: candidate.afterSettling };

    return { id, bounds, direction };
  };

  const answer = (candidate: SwipeCandidate): SwipeAnswer => {
    if (candidate.gesture !== gesture) {
      ({ gesture } = candidate);
      accumulator = SWIPE_START;
    }

    const { state, recognition } = recognizeSwipe(accumulator, candidate);

    accumulator = state;

    return typeof recognition === "string"
      ? recognition
      : decide(candidate, recognition.direction);
  };

  const end = (
    id: number,
    direction: SwipeGestureDirection,
    committed: boolean,
    maxProgress: number
  ) => {
    const started = tracked?.id === id ? tracked : undefined;

    tracked = undefined;
    log("swipe-gesture-ended", {
      direction,
      committed,
      maxProgress: Math.round(maxProgress * 100) / 100,
      ...(started?.afterSettling && { afterSettling: true }),
    });

    const key = started && committed ? tabOfPage(id) : undefined;

    if (!key) {
      return;
    }

    if (direction === "left") {
      views.goBack(key);
    } else {
      views.goForward(key);
    }
  };

  const handlers: SwipeHandlers = {
    tuning: SWIPE_TUNING,
    onCandidate: (candidate) => {
      try {
        return answer(candidate);
      } catch (error) {
        log("swipe-gesture-failed", { error: scrub.stack(error) });

        return "refuse";
      }
    },
    onEnd: (id, direction, committed, maxProgress) => {
      try {
        end(id, direction, committed, maxProgress);
      } catch (error) {
        log("swipe-gesture-failed", { error: scrub.stack(error) });
      }
    },
  };
  let started = false;

  return {
    /**
     * Starts watching for the gesture, or stops at once, forgetting a swipe
     * under way without going anywhere; nothing when already so.
     */
    setEnabled: (on: boolean) => {
      if (on === started) {
        return;
      }

      started = on;
      gesture = undefined;
      accumulator = SWIPE_START;
      tracked = undefined;

      if (on) {
        gestures.start(handlers);
      } else {
        gestures.stop();
      }
    },
  };
};
