import type { ScrollEdge } from "./scroll-edge.ts";
import { containsPoint } from "./window-bounds.ts";
import type { Rectangle } from "./window-bounds.ts";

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
  /** Points across the arrow's circle. */
  overlayDiameter: 44,
  /** Points between the circle and the page's edge once it has arrived. */
  overlayEdgeGap: 8,
  /** The progress at which the circle has fully arrived. */
  arrivalProgress: 0.3,
  /** The circle's opacity as it starts to arrive, before the fade-in. */
  overlayArrivingOpacity: 0.5,
  /** The progress by which the circle has faded in. */
  overlayFadeInProgress: 0.15,
  /** Milliseconds the circle fades out over after a release that navigates. */
  overlayFadeOutDuration: 150,
  /**
   * The circle's fill and the chevron's colour, as `0xRRGGBB`, in both
   * themes: v4's dark `--popover` and `--popover-foreground` as sRGB, to be
   * changed with those tokens.
   */
  overlayFill: 0x17_17_17,
  overlayChevron: 0xfa_fa_fa,
  /** The shadow's opacity, as a share of the circle's. */
  overlayShadowOpacity: 0.3,
  /** Points the shadow blurs over. */
  overlayShadowBlur: 10,
  /** The chevron's half-height and half-width, as shares of the diameter. */
  chevronHalfHeight: 0.17,
  chevronHalfWidth: 0.11,
  /** The chevron's line, as a share of the diameter, and its least width in points. */
  chevronLineWidth: 0.07,
  chevronMinimumLineWidth: 2,
} as const;

/** The addon's file, which the build writes beside main's bundle. */
export const SWIPE_ADDON_FILE = "swipe-gesture.node";

export type SwipeTuning = {
  readonly [Key in keyof typeof SWIPE_TUNING]: number;
};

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

/** Why a recognized swipe is left to the page. */
export type SwipeRefusal =
  | "noView"
  | "pointerOutsideView"
  | "covered"
  | "pointerOverOverlay"
  | "noHistoryEntry"
  | "pageCanStillScroll";

/** A tab's page shown under the pointer: its web contents' id and its view's bounds in the window. */
export interface SwipePage<Key> {
  key: Key;
  id: number;
  bounds: Rectangle;
}

export interface SwipeStart<Key> {
  direction: SwipeGestureDirection;
  /** Whether the window is the main window or a tab's own, the only ones a swipe acts in. */
  takesSwipes: boolean;
  /** The shown page under the pointer in that window, if any. */
  page: SwipePage<Key> | undefined;
  pointer: { x: number; y: number };
  /** Whether a card or menu lies over the window's page. */
  covered: boolean;
  /** The views of Meru's own drawn over the page that leave the rest of it free: a toast, the find bar. */
  overlays: readonly Rectangle[];
  navigation: (
    key: Key
  ) => { canGoBack: boolean; canGoForward: boolean } | null;
  edge: (id: number) => ScrollEdge;
}

/**
 * Whether a recognized swipe goes back or forward on the page under the
 * pointer, or why not: only over a page of the main window or a tab's own,
 * not under a card, a menu or one of Meru's views over the page, with
 * history that way, and once the page itself can scroll no further that
 * way, since it comes first.
 */
export const decideSwipeStart = <Key>({
  direction,
  takesSwipes,
  page,
  pointer,
  covered,
  overlays,
  navigation,
  edge,
}: SwipeStart<Key>):
  | { action: "back" | "forward"; page: SwipePage<Key> }
  | { refusal: SwipeRefusal } => {
  if (!takesSwipes) {
    return { refusal: "noView" };
  }

  if (covered) {
    return { refusal: "covered" };
  }

  if (!page) {
    return { refusal: "pointerOutsideView" };
  }

  if (overlays.some((bounds) => containsPoint(bounds, pointer))) {
    return { refusal: "pointerOverOverlay" };
  }

  const action = SWIPE_DIRECTION_ACTIONS[direction];
  const history = navigation(page.key);

  if (!(action === "back" ? history?.canGoBack : history?.canGoForward)) {
    return { refusal: "noHistoryEntry" };
  }

  const { canScrollLeft, canScrollRight } = edge(page.id);

  if (direction === "left" ? canScrollLeft : canScrollRight) {
    return { refusal: "pageCanStillScroll" };
  }

  return { action, page };
};

/**
 * Where the arrow's circle is drawn in the page, top-left origin, and how:
 * it comes in from outside the edge it goes towards, Back's on the left,
 * arrives at `arrivalProgress` with the edge gap to spare and stays, fading
 * in at first and turning opaque as it arrives, the cue that letting go now
 * navigates. Whether it navigates is AppKit's at release, so nothing marks
 * a commit point.
 */
export const swipeBubbleLayout = (
  progress: number,
  page: { width: number; height: number },
  direction: SwipeGestureDirection,
  tuning: SwipeTuning = SWIPE_TUNING
) => {
  const diameter = tuning.overlayDiameter;
  const arrival = Math.min(1, progress / tuning.arrivalProgress);
  const inset = -diameter / 2 + arrival * (tuning.overlayEdgeGap + diameter);

  return {
    centerX: direction === "left" ? inset : page.width - inset,
    centerY: page.height / 2,
    diameter,
    opacity:
      (tuning.overlayArrivingOpacity +
        arrival * (1 - tuning.overlayArrivingOpacity)) *
      Math.min(1, progress / tuning.overlayFadeInProgress),
    chevronHalfHeight: tuning.chevronHalfHeight * diameter,
    chevronHalfWidth: tuning.chevronHalfWidth * diameter,
    lineWidth: Math.max(
      tuning.chevronMinimumLineWidth,
      tuning.chevronLineWidth * diameter
    ),
  };
};

export type SwipeBubbleLayout = ReturnType<typeof swipeBubbleLayout>;

/**
 * `MERU_SWIPE_PREVIEW`'s value, such as `left:0.5`: the direction and the
 * progress to draw the bubble at, or nothing for anything else.
 */
export const parseSwipePreview = (
  value: string | undefined
): { direction: SwipeGestureDirection; progress: number } | undefined => {
  const [direction, progress] = value?.split(":") ?? [];
  const amount = Number(progress);

  return (direction === "left" || direction === "right") &&
    progress !== "" &&
    Number.isFinite(amount) &&
    amount >= 0 &&
    amount <= 1
    ? { direction, progress: amount }
    : undefined;
};
