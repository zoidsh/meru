import { app, webContents } from "electron";

/**
 * The `webPreferences` of a page Meru zooms, opening at `zoomFactor`.
 * Isolated, Chromium keeps the page's zoom to that page through every
 * navigation and never reads or writes its zoom per host, so Meru's stored
 * factor is the only one, and two apps on one host keep their own.
 */
export const isolatedZoom = (zoomFactor: number) => ({
  zoomMode: "isolated",
  zoomFactor,
});

const live = (webContentsId: number) => {
  const contents = webContents.fromId(webContentsId);

  return contents && !contents.isDestroyed() ? contents : undefined;
};

/** The pages Meru zooms that it reaches by id: the windows pages open. */
export const zoomPages = {
  /** The web contents with the keys, if any of the app's has them. */
  focusedId: () => webContents.getFocusedWebContents()?.id,
  /** Every web contents of the app now. */
  ids: () => webContents.getAllWebContents().map(({ id }) => id),
  /** Where the page is now; nothing once it is gone. */
  url: (webContentsId: number) => live(webContentsId)?.getURL(),
  setZoomFactor: (webContentsId: number, factor: number) => {
    live(webContentsId)?.setZoomFactor(factor);
  },
  /**
   * Told as any of the app's windows gains or loses the keys and as any page
   * made from now on loads a new document, which may change what zooms.
   */
  onChange: (listener: () => void) => {
    app.on("browser-window-focus", listener);
    app.on("browser-window-blur", listener);
    app.on("web-contents-created", (_event, contents) => {
      contents.on("did-navigate", listener);
    });
  },
};

export type ZoomPages = typeof zoomPages;
