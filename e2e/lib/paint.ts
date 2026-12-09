import type { ElectronApplication, Locator, Page } from "@playwright/test";

/**
 * The grey `target` paints `across` its width from its left, at its middle,
 * as the page's web contents captures it: Chromium's auto dark is in paint
 * alone, so no computed style shows it. Read where the paint is a neutral
 * grey, so the bitmap's channel order does not matter.
 */
export const paintedGrey = async (
  app: ElectronApplication,
  page: Page,
  target: Locator,
  across = 0.5
) => {
  await target.scrollIntoViewIfNeeded();
  // A capture holds the last frame drawn, so one is drawn after any change.
  await page.evaluate(
    () =>
      // oxlint-disable-next-line promise/avoid-new -- a frame is only had by waiting for one
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      })
  );

  const box = await target.boundingBox();

  if (!box) {
    throw new Error("The target is not drawn");
  }

  return app.evaluate(
    async ({ webContents }, { url, x, y }) => {
      const contents = webContents
        .getAllWebContents()
        .find((candidate) => candidate.getURL() === url);

      if (!contents) {
        throw new Error("No web contents shows the page");
      }

      const image = await contents.capturePage({ x, y, width: 1, height: 1 });

      const [grey] = image.toBitmap();

      if (grey === undefined) {
        throw new Error("Nothing was captured");
      }

      return grey;
    },
    {
      url: page.url(),
      x: Math.round(box.x + box.width * across),
      y: Math.round(box.y + box.height / 2),
    }
  );
};
