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
