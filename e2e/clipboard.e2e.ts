import type { Page } from "@playwright/test";

import { expect, findPage, test, writeState } from "./lib/app.ts";
import { DOCS_FILE_PATH } from "./lib/stand-in.ts";

/**
 * What the page is told of reading the clipboard, by Chromium's permission
 * check, which reads nothing of the clipboard itself.
 */
const clipboardReadState = (page: Page) =>
  page.evaluate(async () => {
    const status = await navigator.permissions.query({
      name: "clipboard-read" as PermissionName,
    });

    return status.state;
  });

const extensionGlobals = (page: Page) =>
  page.evaluate(() => [
    Reflect.get(window, "_docs_chrome_extension_exists"),
    Reflect.get(window, "_docs_chrome_extension_permissions"),
  ]);

test("Docs' page may read the clipboard unasked and finds the Docs Offline extension's globals before its first script, as v3 gave it, while Gmail's page gets neither", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const doc = `${standIn.docsUrl}${DOCS_FILE_PATH.slice(1)}`;

  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          { id: "d", app: "docs", url: doc, title: "" },
        ],
        selectedTabId: "d",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp({ MERU_TEST_APP_URLS: standIn.appUrlsWithDocs });
  const docs = await findPage(app, doc);
  const gmail = await findPage(app, standIn.url);
  const expected = [true, ["clipboardRead", "clipboardWrite"]];

  expect(
    await docs.evaluate(() => Reflect.get(window, "seenByFirstScript"))
  ).toStrictEqual(expected);
  expect(await extensionGlobals(docs)).toStrictEqual(expected);
  expect(await clipboardReadState(docs)).toBe("granted");

  expect(await extensionGlobals(gmail)).toStrictEqual([undefined, undefined]);
  expect(await clipboardReadState(gmail)).toBe("denied");
});
