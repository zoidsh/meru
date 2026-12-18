import type { ElectronApplication, Page } from "@playwright/test";

import { expect, findPage, test, writeState } from "./lib/app.ts";

test.skip(
  process.platform !== "darwin",
  "Only macOS's sessions get the scroll-edge preload"
);

/** Three scrollers 300px wide, each over content of its own. */
const SCROLLERS = `
  <div id="wide" style="overflow-x: auto; width: 300px; height: 60px">
    <div style="width: 1000px">A wide table</div>
  </div>
  <div id="contained" style="overflow-x: auto; overscroll-behavior-x: contain; width: 300px; height: 60px">
    <div>Keeps its overscroll</div>
  </div>
  <div id="rtl" dir="rtl" style="overflow-x: auto; width: 300px; height: 60px">
    <div style="width: 1000px">Right to left</div>
  </div>
  <div id="row" style="overflow: hidden; white-space: nowrap; width: 300px; height: 60px">
    <span>An inbox row whose subject runs on far past the width it is given, truncated as Gmail's are</span>
  </div>`;

const AT_BOTH = { canScrollLeft: false, canScrollRight: false };

/** Puts the scrollers in the page, under its own heading. */
const addScrollers = (page: Page) =>
  page.evaluate((markup) => {
    document.body.insertAdjacentHTML("afterbegin", markup);
  }, SCROLLERS);

/** Moves Playwright's own pointer, never the system's, over the element's middle. */
const pointAt = async (page: Page, id: string) => {
  const { x, y } = await page.evaluate((wanted) => {
    const box = document.querySelector(`#${wanted}`)?.getBoundingClientRect();

    return {
      x: (box?.left ?? 0) + (box?.width ?? 0) / 2,
      y: (box?.top ?? 0) + (box?.height ?? 0) / 2,
    };
  }, id);

  await page.mouse.move(x, y);
};

const scrollTo = (page: Page, id: string, scrollLeft: number) =>
  page.evaluate(
    ({ wanted, offset }) => {
      const element = document.querySelector(`#${wanted}`);

      if (element) {
        element.scrollLeft = offset;
      }
    },
    { wanted: id, offset: scrollLeft }
  );

/** What main holds of the page's scroll edge, read by its web contents' id. */
const edgeOf = (app: ElectronApplication, url: string) =>
  app.evaluate(({ webContents }, wanted) => {
    const page = webContents
      .getAllWebContents()
      .find((contents) => contents.getURL().startsWith(wanted));
    const swipe = Reflect.get(globalThis, "meruTestSwipe") as {
      scrollEdge: (id: number) => unknown;
    };

    return page && swipe.scrollEdge(page.id);
  }, url);

test("main follows where the page under the pointer can still scroll sideways, and forgets it with the document", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [{ id: "d", app: "drive", url: standIn.driveUrl, title: "" }],
        selectedTabId: "d",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const drive = await findPage(app, standIn.driveUrl);
  const edge = () => edgeOf(app, standIn.driveUrl);

  await addScrollers(drive);
  await pointAt(drive, "wide");
  await expect
    .poll(edge)
    .toStrictEqual({ canScrollLeft: false, canScrollRight: true });

  await scrollTo(drive, "wide", 350);
  await expect
    .poll(edge)
    .toStrictEqual({ canScrollLeft: true, canScrollRight: true });

  await scrollTo(drive, "wide", 700);
  await expect
    .poll(edge)
    .toStrictEqual({ canScrollLeft: true, canScrollRight: false });

  await pointAt(drive, "rtl");
  await expect
    .poll(edge)
    .toStrictEqual({ canScrollLeft: true, canScrollRight: false });

  await scrollTo(drive, "rtl", -700);
  await expect
    .poll(edge)
    .toStrictEqual({ canScrollLeft: false, canScrollRight: true });

  await pointAt(drive, "contained");
  await expect
    .poll(edge)
    .toStrictEqual({ canScrollLeft: true, canScrollRight: true });

  await drive.reload();
  await expect.poll(edge).toStrictEqual(AT_BOTH);
});

test("Gmail's page reports beside its own preload, and a truncated inbox row never counts as a scroller", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);
  const edge = () => edgeOf(app, standIn.url);

  await addScrollers(gmail);
  await pointAt(gmail, "wide");
  await expect
    .poll(edge)
    .toStrictEqual({ canScrollLeft: false, canScrollRight: true });

  await pointAt(gmail, "row");
  await expect.poll(edge).toStrictEqual(AT_BOTH);
});
