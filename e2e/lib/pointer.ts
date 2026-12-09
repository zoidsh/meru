import type { Locator, Page } from "@playwright/test";

import { expect } from "./app.ts";

/**
 * Moves the pointer onto a row of a list until it is selected. The list takes
 * a move that tells no movement for one of Chromium's made-up ones, and a page
 * busy enough to queue the moves sent to it hears them merged: the page's
 * first so merged tells none, as one move straight onto a row can. A person's
 * pointer reaches a row in many moves, which the next one selects; so here a
 * move within the row follows until it does.
 */
export const pointTo = async (page: Page, row: Locator) => {
  await expect(async () => {
    const box = await row.boundingBox();

    if (!box) {
      throw new Error("no such row");
    }

    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;

    await page.mouse.move(x - 1, y);
    await page.mouse.move(x, y);
    await expect(row).toBeFocused({ timeout: 1000 });
  }).toPass();
};

/**
 * Moves the pointer onto `target` until `shown` shows, as a hover would: a
 * page busy enough to merge the moves sent to it can hear none that reaches
 * a link, so its URL is never told. A move within the target follows until
 * `shown` does.
 */
export const hoverUntil = async (
  page: Page,
  target: Locator,
  shown: Locator
) => {
  await expect(async () => {
    const box = await target.boundingBox();

    if (!box) {
      throw new Error("no such target");
    }

    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;

    await page.mouse.move(x - 1, y);
    await page.mouse.move(x, y);
    await expect(shown).toBeVisible({ timeout: 1000 });
  }).toPass();
};
