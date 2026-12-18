import { expect, findPage, test, writeState } from "./lib/app.ts";
import { findTitlebar } from "./lib/own-window.ts";

test.skip(
  process.platform !== "darwin",
  "Only macOS has the two-finger swipe's addon"
);

test("the packed app loads the swipe addon, which finds the main window and a tab's own by Electron's handles and draws the bubble in each", async ({
  launchApp,
  standIn,
  userDataDir,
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

  await findPage(app, "meru-app:");
  await findTitlebar(app);

  const found = await app.evaluate(({ BaseWindow, BrowserWindow }) => {
    const swipe = Reflect.get(globalThis, "meruTestSwipe") as {
      loaded: boolean;
      hasWindow: (handle: Buffer) => boolean;
      previewBubble: (
        handle: Buffer,
        bounds: { x: number; y: number; width: number; height: number },
        direction: "left" | "right",
        progress: number
      ) => boolean;
      hideBubble: () => void;
    };
    const windows = BaseWindow.getAllWindows();
    const handleOf = (main: boolean) =>
      windows
        .find((window) => window instanceof BrowserWindow === main)
        ?.getNativeWindowHandle() ?? Buffer.alloc(8);

    const page = { x: 0, y: 0, width: 400, height: 300 };
    const drawn = {
      main: swipe.previewBubble(handleOf(true), page, "left", 0.5),
      own: swipe.previewBubble(handleOf(false), page, "right", 1),
      none: swipe.previewBubble(Buffer.alloc(8), page, "left", 0.5),
    };

    swipe.hideBubble();

    return {
      loaded: swipe.loaded,
      main: swipe.hasWindow(handleOf(true)),
      own: swipe.hasWindow(handleOf(false)),
      none: swipe.hasWindow(Buffer.alloc(8)),
      drawn,
    };
  });

  expect(found).toStrictEqual({
    loaded: true,
    main: true,
    own: true,
    none: false,
    drawn: { main: true, own: true, none: false },
  });
});
