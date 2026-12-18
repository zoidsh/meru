import type { ElectronApplication } from "@playwright/test";

import { expect, findPage, readState, shownViews, test } from "./lib/app.ts";
import {
  DELEGATED_ACCOUNT_ID,
  DELEGATED_PATH,
  FULL_MESSAGE_TITLE,
  OWNER_ROOT_PATH,
  STAND_IN_TITLE,
} from "./lib/stand-in.ts";

interface SavedState {
  profiles: Record<string, unknown>[];
}

const windowCount = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

const shownUrls = async (app: ElectronApplication) => {
  const views = await shownViews(app);

  return views.map(({ url }) => url);
};

/** The first profile's stored mailbox, or "none" without the key. */
const storedMailbox = async (userDataDir: string) => {
  const { profiles } = await readState<SavedState>(userDataDir);
  const [profile] = profiles;

  return profile && Object.hasOwn(profile, "delegatedAccountId")
    ? profile.delegatedAccountId
    : "none";
};

test("switches Gmail's tab to the delegated mailbox Gmail opens, with no window, opens it again at the next launch, and goes back to the owner's", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const delegatedUrl = `${standIn.url}${DELEGATED_PATH.slice(1)}`;
  const ownerUrl = `${standIn.url}${OWNER_ROOT_PATH.slice(1)}`;
  const first = await launchApp();
  const view = await findPage(first, standIn.url);

  await view
    .getByRole("button", { name: "Open the delegated mailbox" })
    .click();

  await expect.poll(() => shownUrls(first)).toStrictEqual([delegatedUrl]);
  await expect
    .poll(() => storedMailbox(userDataDir))
    .toBe(DELEGATED_ACCOUNT_ID);
  expect(await windowCount(first)).toBe(1);

  await first.close();

  const second = await launchApp();
  const delegated = await findPage(second, delegatedUrl);

  await expect(
    delegated.getByRole("heading", { name: STAND_IN_TITLE })
  ).toBeVisible();
  expect(await shownUrls(second)).toStrictEqual([delegatedUrl]);

  await delegated
    .getByRole("button", { name: "Open your own mailbox" })
    .click();

  await expect.poll(() => shownUrls(second)).toStrictEqual([ownerUrl]);

  const owner = await findPage(second, ownerUrl);

  // The stand-in serves the owner's root as its full message page.
  await expect(
    owner.getByRole("heading", { name: FULL_MESSAGE_TITLE })
  ).toBeVisible();
  await expect.poll(() => storedMailbox(userDataDir)).toBe("none");
  expect(await windowCount(second)).toBe(1);
});

test("a link in mail to a delegated mailbox Gmail sends back to the owner's loads in Gmail's tab and leaves no mailbox stored, so a relaunch opens Gmail's home", async ({
  launchApp,
  standIn,
  userDataDir,
}) => {
  const delegatedUrl = `${standIn.url}${DELEGATED_PATH.slice(1)}`;
  const ownerUrl = `${standIn.url}${OWNER_ROOT_PATH.slice(1)}`;
  const first = await launchApp();
  const view = await findPage(first, standIn.url);

  await view
    .getByRole("button", { name: "Open the delegated mailbox" })
    .click();
  await expect
    .poll(() => storedMailbox(userDataDir))
    .toBe(DELEGATED_ACCOUNT_ID);

  const delegated = await findPage(first, delegatedUrl);

  await delegated
    .getByRole("link", { name: "A delegated mailbox in mail" })
    .click();

  // A redirect keeps the link's hash.
  await expect
    .poll(() => shownUrls(first))
    .toStrictEqual([`${ownerUrl}#inbox/1`]);
  await expect.poll(() => storedMailbox(userDataDir)).toBe("none");
  expect(await windowCount(first)).toBe(1);

  await first.close();

  const second = await launchApp();

  await findPage(second, standIn.url);

  expect(await shownUrls(second)).toStrictEqual([standIn.url]);
});
