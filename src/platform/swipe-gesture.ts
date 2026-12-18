import path from "node:path";

import type { Platform } from "#core/platform.ts";
import { SWIPE_ADDON_FILE } from "#core/swipe-gesture.ts";
import type {
  SwipeGestureDirection,
  SwipeTuning,
} from "#core/swipe-gesture.ts";
import type { Rectangle } from "#core/window-bounds.ts";

/**
 * A scroll event that may start a two-finger swipe: the deltas, the window
 * it is over as the bytes `getNativeWindowHandle()` returns, and the pointer
 * in that window's content in top-left-origin points.
 */
export interface SwipeCandidate {
  /** Changes at each gesture's Began, so what was summed for the last is dropped. */
  gesture: number;
  deltaX: number;
  deltaY: number;
  window: Buffer;
  x: number;
  y: number;
  /** Whether this gesture began while the last was still settling after its release. */
  afterSettling: boolean;
}

/** The page a recognized swipe acts on, by its web contents' id. */
export interface SwipeTarget {
  id: number;
  bounds: Rectangle;
  direction: SwipeGestureDirection;
}

export type SwipeAnswer = "pending" | "refuse" | SwipeTarget;

export interface SwipeHandlers {
  tuning: Pick<SwipeTuning, "completionAmount" | "staleTrackingTimeout">;
  /** Answered synchronously, as the scroll event waits for it. */
  onCandidate: (candidate: SwipeCandidate) => SwipeAnswer;
  /** A tracked swipe's release, once. */
  onEnd: (
    id: number,
    direction: SwipeGestureDirection,
    committed: boolean,
    maxProgress: number
  ) => void;
}

export interface SwipeGestures {
  /** Whether System Settings has Swipe between pages on two fingers now. */
  isTrackingEnabled: () => boolean;
  start: (handlers: SwipeHandlers) => void;
  /** Forgets any tracked swipe without reporting it. */
  stop: () => void;
  /** Whether a window of the app has the content view `handle` names. */
  hasWindow: (handle: Buffer) => boolean;
}

/**
 * The addon's own calls, which take and give only what it can make without
 * Node's context: the answer is written into `answer`, never returned.
 */
export interface SwipeAddon {
  start: (
    onCandidate: (
      gesture: number,
      deltaX: number,
      deltaY: number,
      window: bigint,
      x: number,
      y: number,
      afterSettling: boolean
    ) => void,
    onEnd: (
      id: number,
      direction: number,
      committed: boolean,
      maxProgress: number
    ) => void,
    answer: ArrayBuffer,
    completionAmount: number,
    staleTrackingTimeout: number
  ) => void;
  stop: () => void;
  isTrackingEnabled: () => boolean;
  hasWindow: (handle: Buffer) => boolean;
}

/** What the addon reads an answer from: kind, id, direction, x, y, width, height. */
export const SWIPE_ANSWER_LENGTH = 7;

export const SWIPE_ANSWER_KINDS = { pending: 0, refuse: 1, track: 2 } as const;

const DIRECTIONS: readonly SwipeGestureDirection[] = ["left", "right"];

/**
 * Hands what escaped a handler to the process's uncaught-exception
 * handling, rather than to the addon, which would lose it.
 */
const rethrowLater = (error: unknown) => {
  queueMicrotask(() => {
    throw error;
  });
};

const handleOf = (pointer: bigint) => {
  const handle = Buffer.alloc(8);

  handle.writeBigUInt64LE(pointer);

  return handle;
};

const write = (into: Float64Array, answer: SwipeAnswer) => {
  into.fill(0);

  if (typeof answer === "string") {
    into[0] = SWIPE_ANSWER_KINDS[answer];

    return;
  }

  const { id, bounds, direction } = answer;

  into.set([
    SWIPE_ANSWER_KINDS.track,
    id,
    DIRECTIONS.indexOf(direction),
    bounds.x,
    bounds.y,
    bounds.width,
    bounds.height,
  ]);
};

/** The gestures over the addon's calls, which tests give a fake of. */
export const swipeGesturesOver = (
  addon: SwipeAddon,
  rethrow: (error: unknown) => void = rethrowLater
): SwipeGestures => ({
  isTrackingEnabled: () => addon.isTrackingEnabled(),
  start: ({ tuning, onCandidate, onEnd }) => {
    // An ArrayBuffer of its own, so its memory lies outside V8's heap and
    // stays where the addon found it.
    const buffer = new ArrayBuffer(
      SWIPE_ANSWER_LENGTH * Float64Array.BYTES_PER_ELEMENT
    );
    const answer = new Float64Array(buffer);

    addon.start(
      (gesture, deltaX, deltaY, window, x, y, afterSettling) => {
        try {
          write(
            answer,
            onCandidate({
              gesture,
              deltaX,
              deltaY,
              window: handleOf(window),
              x,
              y,
              afterSettling,
            })
          );
        } catch (error) {
          write(answer, "refuse");
          rethrow(error);
        }
      },
      (id, direction, committed, maxProgress) => {
        try {
          onEnd(id, DIRECTIONS[direction] ?? "left", committed, maxProgress);
        } catch (error) {
          rethrow(error);
        }
      },
      buffer,
      tuning.completionAmount,
      tuning.staleTrackingTimeout
    );
  },
  stop: () => {
    addon.stop();
  },
  hasWindow: (handle) => addon.hasWindow(handle),
});

/**
 * The two-finger swipe's native half, loaded from beside main's bundle on
 * macOS, where Electron finds it unpacked from the archive; none elsewhere.
 * Throws when the addon is missing or does not load.
 */
export const createSwipeGestures = (
  platform: Platform,
  directory = import.meta.dirname
): SwipeGestures | undefined => {
  if (platform !== "darwin") {
    return;
  }

  const addon = { exports: {} as SwipeAddon };

  process.dlopen(addon, path.join(directory, SWIPE_ADDON_FILE));

  return swipeGesturesOver(addon.exports);
};
