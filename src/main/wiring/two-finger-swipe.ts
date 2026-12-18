import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import {
  recognizeSwipe,
  SWIPE_START,
  SWIPE_TUNING,
} from "#core/swipe-gesture.ts";
import type {
  SwipeAnswer,
  SwipeCandidate,
  SwipeGestures,
} from "#platform/swipe-gesture.ts";

import { exposeSwipeGesturesToSuite } from "./test-build.ts";

/**
 * The two-finger swipe on macOS, recognized and refused: until main's rule
 * at a swipe's start is built, every recognized swipe is logged and left to
 * the page.
 */
export const wireTwoFingerSwipe = ({
  log,
  load,
}: {
  log: Log;
  /** The addon, or none where the platform has no two-finger swipe. */
  load: () => SwipeGestures | undefined;
}) => {
  let gestures: SwipeGestures | undefined;

  try {
    gestures = load();
  } catch (error) {
    log("swipe-gestures-unavailable", { error: scrub.error(error) });
  }

  exposeSwipeGesturesToSuite(gestures);

  if (!gestures) {
    return;
  }

  let gesture: number | undefined;
  let accumulator = SWIPE_START;

  const answer = (candidate: SwipeCandidate): SwipeAnswer => {
    if (candidate.gesture !== gesture) {
      ({ gesture } = candidate);
      accumulator = SWIPE_START;
    }

    const { state, recognition } = recognizeSwipe(accumulator, candidate);

    accumulator = state;

    if (typeof recognition === "string") {
      return recognition;
    }

    log("swipe-gesture-recognized", {
      direction: recognition.direction,
      reason: "inert",
      ...(candidate.afterSettling && { afterSettling: true }),
    });

    return "refuse";
  };

  gestures.start({
    tuning: SWIPE_TUNING,
    onCandidate: (candidate) => {
      try {
        return answer(candidate);
      } catch (error) {
        log("swipe-gesture-failed", { error: scrub.stack(error) });

        return "refuse";
      }
    },
    onEnd: (_id, direction, committed, maxProgress) => {
      log("swipe-gesture-ended", { direction, committed, maxProgress });
    },
  });

  log("swipe-gestures-ready", {
    trackingEnabled: gestures.isTrackingEnabled(),
  });
};
