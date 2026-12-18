import type {
  SwipeAnswer,
  SwipeCandidate,
  SwipeGestures,
  SwipeHandlers,
} from "./swipe-gesture.ts";

/**
 * Gestures a test feeds: each candidate goes to the started handlers as the
 * addon's would, and the test reads what they answered. A candidate fed
 * while stopped is answered by no one, as the addon then forwards nothing.
 */
export const createFakeSwipeGestures = ({
  trackingEnabled = true,
  windows = [] as Buffer[],
} = {}) => {
  let handlers: SwipeHandlers | undefined;

  const gestures: SwipeGestures = {
    isTrackingEnabled: () => trackingEnabled,
    start: (next) => {
      handlers = next;
    },
    stop: () => {
      handlers = undefined;
    },
    hasWindow: (handle) => windows.some((window) => window.equals(handle)),
    previewBubble: (handle) => windows.some((window) => window.equals(handle)),
    hideBubble: () => {
      // The fake draws nothing.
    },
  };

  const candidate = (
    event: Partial<SwipeCandidate> & Pick<SwipeCandidate, "deltaX" | "deltaY">
  ): SwipeAnswer | undefined =>
    handlers?.onCandidate({
      gesture: 1,
      window: Buffer.alloc(8),
      x: 0,
      y: 0,
      afterSettling: false,
      ...event,
    });

  return {
    gestures,
    candidate,
    end: (...args: Parameters<SwipeHandlers["onEnd"]>) => {
      handlers?.onEnd(...args);
    },
    started: () => handlers !== undefined,
    tuning: () => handlers?.tuning,
  };
};
