import { coversPage } from "#core/overlay.ts";

import type { Overlays } from "../overlay.ts";
import type { OwnWindows } from "../own-windows.ts";

/**
 * Whether a card or menu lies over the page of the tab `key` names, in its
 * own window, or else of the main window, which a swipe then leaves alone.
 */
export const pageCovered =
  ({
    overlays,
    ownWindows,
  }: {
    overlays: Pick<Overlays, "current">;
    ownWindows: Pick<OwnWindows, "cardContentsId">;
  }) =>
  (key?: Parameters<OwnWindows["cardContentsId"]>[0]) =>
    key === undefined
      ? coversPage(overlays.current())
      : ownWindows.cardContentsId(key) !== undefined;
