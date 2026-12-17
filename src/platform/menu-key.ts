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
  // `before-input-event` carries keys alone.
  contents.on("input-event", (_event, input) => {
    if (input.type === "mouseDown") {
      ({ state } = readMenuKey(state, input));
    }
  });
  // Alt+Tab takes the keys away mid-tap, and its release never comes.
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
