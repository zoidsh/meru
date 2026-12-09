import type { Page } from "@playwright/test";

import { expect, findPage, test, writeState } from "./lib/app.ts";
import { findTitlebar } from "./lib/own-window.ts";
import { hoverUntil } from "./lib/pointer.ts";
import { ELSEWHERE_URL, NEXT_WEEK_PATH } from "./lib/stand-in.ts";

/** Hovers the link named `name`, then the page's empty corner. */
const hoverOnAndOff = async (page: Page, name: string, shown: string) => {
  const pill = page.getByText(shown, { exact: true });

  await hoverUntil(page, page.getByRole("link", { name }), pill);

  await page.mouse.move(1, 1);
  await expect(pill).toBeHidden();
};

test("a hovered link's URL shows at the bottom left of the page, in a tab's own window too", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          {
            id: "c",
            app: "calendar",
            url: standIn.calendarUrl,
            title: "",
            ownWindow: true,
          },
        ],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();

  // Awaited before anything else, so the shell's renderer is not left paused.
  await findTitlebar(app);

  const gmail = await findPage(app, standIn.url);

  await hoverOnAndOff(gmail, "Another site", ELSEWHERE_URL);

  const [innerWidth, innerHeight] = await gmail.evaluate(() => [
    window.innerWidth,
    window.innerHeight,
  ]);

  const pill = gmail.getByText(ELSEWHERE_URL, { exact: true });

  await hoverUntil(
    gmail,
    gmail.getByRole("link", { name: "Another site" }),
    pill
  );

  const box = await pill.boundingBox();

  expect(box?.x).toBe(0);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBe(innerHeight);
  expect(box?.width).toBeLessThanOrEqual(innerWidth / 2);

  const calendar = await findPage(app, standIn.calendarUrl);

  await hoverOnAndOff(
    calendar,
    "Next week",
    `${standIn.calendarUrl}${NEXT_WEEK_PATH.slice(1)}`
  );

  // On a right-to-left page the URL still reads left to right.
  await calendar.evaluate(() => {
    document.documentElement.dir = "rtl";
  });
  await hoverUntil(
    calendar,
    calendar.getByRole("link", { name: "Next week" }),
    calendar.getByText(NEXT_WEEK_PATH, { exact: true })
  );

  const origin = await calendar
    .getByText(standIn.calendarUrl.slice(0, -1), { exact: true })
    .boundingBox();
  const rest = await calendar
    .getByText(NEXT_WEEK_PATH, { exact: true })
    .boundingBox();

  expect(origin?.x).toBeLessThan(rest?.x ?? 0);
});
