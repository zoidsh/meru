import { app, webContents as allWebContents } from "electron";
import type { WebContents } from "electron";

import { readMenuKey } from "#core/menu-key.ts";
import type { MenuKeyState } from "#core/menu-key.ts";

import { windowOf } from "./view-host.ts";

const watch = (
  contents: WebContents,
  open: (windowId: number | undefined) => boolean
) => {
  let state: MenuKeyState = "idle";

  contents.on("before-input-event", (event, input) => {
    const read = readMenuKey(state, input);

    ({ state } = read);

    if (read.opens && open(windowOf(contents)?.id)) {
      event.preventDefault();
    }
  });
  // A click while Alt is down means Alt was held for the click, and only
  // `input-event` reports presses of the mouse.
  contents.on("input-event", (_event, input) => {
    if (input.type === "mouseDown") {
      ({ state } = readMenuKey(state, input));
    }
  });
  // Alt's release lands wherever the keys went meanwhile, Alt+Tab's in
  // another app, so a later lone release here must not count.
  contents.on("blur", () => {
    state = "idle";
  });
};

/**
 * Tells `open` of F10 or a bare tap of Alt in any web contents of the app,
 * those made already and those to come, with the id of the window it shows
 * in; the key goes no further, to the page or the menu bar, only when
 * `open` says it opened a menu.
 */
export const watchMenuKeys = (
  open: (windowId: number | undefined) => boolean
) => {
  for (const contents of allWebContents.getAllWebContents()) {
    watch(contents, open);
  }

  app.on("web-contents-created", (_event, contents) => {
    watch(contents, open);
  });
};
