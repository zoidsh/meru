import type { ElectronApplication } from "@playwright/test";

import { MEET_KEYS } from "#core/meet-call.ts";
import type { CapturedDisplayAwake } from "#platform/display-awake.ts";
import type { CapturedGlobalShortcuts } from "#platform/global-shortcuts.ts";

import {
  SHELL_URL,
  clickMenuItem,
  expect,
  findPage,
  test,
  writeState,
} from "./lib/app.ts";
import { MEET_CALL_PATH } from "./lib/stand-in.ts";

/** The global keys the suite's build holds now, and whether the display is kept awake. */
const held = (app: ElectronApplication) =>
  app.evaluate(() => ({
    keys: [
      ...(
        Reflect.get(
          globalThis,
          "meruTestGlobalShortcuts"
        ) as CapturedGlobalShortcuts
      ).held.keys(),
    ],
    awake:
      (Reflect.get(globalThis, "meruTestDisplayAwake") as CapturedDisplayAwake)
        .held.size > 0,
  }));

/** Presses the global key as the system would, whichever app is in front. */
const press = (app: ElectronApplication, accelerator: string) =>
  app.evaluate((_electron, key) => {
    (
      Reflect.get(
        globalThis,
        "meruTestGlobalShortcuts"
      ) as CapturedGlobalShortcuts
    ).held.get(key)?.();
  }, accelerator);

test("a Meet tab holds the microphone and camera keys and the display awake, each key clicking its button in the page, until the tab closes", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const callUrl = `${standIn.meetUrl}${MEET_CALL_PATH.slice(1)}`;

  await writeState(userDataDir, {
    profiles: [
      {
        id: "p",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          { id: "meet", app: "meet", url: callUrl, title: "" },
        ],
        selectedTabId: "meet",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();

  await findPage(app, SHELL_URL);

  const meet = await findPage(app, callUrl);
  const microphone = meet.getByRole("button", { name: "Microphone" });
  const camera = meet.getByRole("button", { name: "Camera" });

  await expect(microphone).toBeVisible();
  await expect
    .poll(() => held(app))
    .toStrictEqual({
      keys: [MEET_KEYS.microphone, MEET_KEYS.camera],
      awake: true,
    });

  await press(app, MEET_KEYS.microphone);
  await expect(microphone).toHaveAttribute("data-is-muted", "true");
  await expect(camera).toHaveAttribute("data-is-muted", "false");

  await press(app, MEET_KEYS.camera);
  await expect(camera).toHaveAttribute("data-is-muted", "true");

  await press(app, MEET_KEYS.microphone);
  await expect(microphone).toHaveAttribute("data-is-muted", "false");

  await clickMenuItem(app, "tab.close");
  await expect.poll(() => held(app)).toStrictEqual({ keys: [], awake: false });
});
