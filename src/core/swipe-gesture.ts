/**
 * The two-finger swipe's numbers, all of them: the native side holds none and
 * is handed what it needs at start. The recognition values are v3's measured
 * ones.
 */
export const SWIPE_TUNING = {
  /** Points sideways a gesture must reach before it names a direction. */
  minimumHorizontalDelta: 3,
  /** Points up or down past which a gesture is a scroll, for good. */
  maximumVerticalDelta: 20,
  /** How many times the vertical delta the horizontal one must exceed. */
  horizontalDominanceRatio: 1,
  /** AppKit's progress from which a gesture it completed unreleased counts as committed. */
  completionAmount: 0.99,
  /** Milliseconds after which a tracked gesture AppKit never finished is let go. */
  staleTrackingTimeout: 10_000,
} as const;

/** The addon's file, which the build writes beside main's bundle. */
export const SWIPE_ADDON_FILE = "swipe-gesture.node";

export type SwipeTuning = typeof SWIPE_TUNING;

/**
 * Named after the sign of the content's movement as AppKit reports it, as
 * the three-finger swipe's are, so `left` goes back.
 */
export type SwipeGestureDirection = "left" | "right";

export const SWIPE_DIRECTION_ACTIONS = {
  left: "back",
  right: "forward",
} as const satisfies Record<SwipeGestureDirection, "back" | "forward">;

/** The deltas summed since the gesture's Began, and whether it was refused. */
export interface SwipeAccumulator {
  deltaX: number;
  deltaY: number;
  refused: boolean;
}

export const SWIPE_START: SwipeAccumulator = {
  deltaX: 0,
  deltaY: 0,
  refused: false,
};

export type SwipeRecognition =
  | "pending"
  | "refuse"
  | { direction: SwipeGestureDirection };

/**
 * One scroll event of a gesture added to what came before it since its
 * Began: a scroll that went far enough up or down is refused until the next
 * Began, so one that turns sideways never navigates; one that went far
 * enough sideways, and more sideways than up or down, names its direction.
 */
export const recognizeSwipe = (
  state: SwipeAccumulator,
  event: { deltaX: number; deltaY: number },
  tuning: Pick<
    SwipeTuning,
    | "minimumHorizontalDelta"
    | "maximumVerticalDelta"
    | "horizontalDominanceRatio"
  > = SWIPE_TUNING
): { state: SwipeAccumulator; recognition: SwipeRecognition } => {
  if (state.refused) {
    return { state, recognition: "refuse" };
  }

  const next = {
    deltaX: state.deltaX + event.deltaX,
    deltaY: state.deltaY + event.deltaY,
    refused: false,
  };
  const horizontal = Math.abs(next.deltaX);
  const vertical = Math.abs(next.deltaY);

  if (vertical > tuning.maximumVerticalDelta) {
    return { state: { ...next, refused: true }, recognition: "refuse" };
  }

  if (
    horizontal < tuning.minimumHorizontalDelta ||
    horizontal <= vertical * tuning.horizontalDominanceRatio
  ) {
    return { state: next, recognition: "pending" };
  }

  return {
    state: next,
    recognition: { direction: next.deltaX > 0 ? "left" : "right" },
  };
};
