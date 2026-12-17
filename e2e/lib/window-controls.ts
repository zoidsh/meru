import type { Page } from "@playwright/test";

/**
 * Whether the window controls overlay shows and where it leaves the
 * titlebar free, as Chromium gives it to a page of the window, its own or a view's, read after
 * a whole frame has passed at the window's width.
 */
export const readOverlay = (page: Page) =>
  page.evaluate(
    () =>
      // oxlint-disable-next-line promise/avoid-new -- a frame is only had by waiting for one
      new Promise<{ visible: boolean; left: number; right: number }>(
        (resolve) => {
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              // TypeScript's DOM types have no window controls overlay yet.
              const overlay = Reflect.get(
                navigator,
                "windowControlsOverlay"
              ) as
                | { visible: boolean; getTitlebarAreaRect: () => DOMRect }
                | undefined;
              // Without the overlay the rectangle is all zeros.
              const area = overlay?.visible
                ? overlay.getTitlebarAreaRect()
                : new DOMRect(0, 0, window.innerWidth, 0);

              resolve({
                visible: overlay?.visible ?? false,
                left: area.x,
                right: area.x + area.width,
              });
            })
          );
        }
      )
  );
