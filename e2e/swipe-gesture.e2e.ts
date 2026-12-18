import { expect, findPage, test, writeState } from "./lib/app.ts";
import { findTitlebar } from "./lib/own-window.ts";

test.skip(
  process.platform !== "darwin",
  "Only macOS has the two-finger swipe's addon"
);

test("the packed app loads the swipe addon, which finds the main window and a tab's own by Electron's handles", async ({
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
    };
    const windows = BaseWindow.getAllWindows();
    const handleOf = (main: boolean) =>
      windows
        .find((window) => window instanceof BrowserWindow === main)
        ?.getNativeWindowHandle() ?? Buffer.alloc(8);

    return {
      loaded: swipe.loaded,
      main: swipe.hasWindow(handleOf(true)),
      own: swipe.hasWindow(handleOf(false)),
      none: swipe.hasWindow(Buffer.alloc(8)),
    };
  });

  expect(found).toStrictEqual({
    loaded: true,
    main: true,
    own: true,
    none: false,
  });
});
