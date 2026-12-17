import { writeFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication, Page } from "@playwright/test";
import type { KeyboardInputEvent } from "electron";

import { DAY } from "#core/entitlement.ts";

import {
  NO_TRIAL,
  SHELL_URL,
  clickMenuItem,
  expect,
  findOverlayDocument,
  findPage,
  readState,
  test,
  writeState,
} from "./lib/app.ts";
import { KEYS } from "./lib/keys.ts";
import type { Key } from "./lib/keys.ts";
import { emitSettingsFocus, openSettings } from "./lib/settings.ts";
import type { StandIn } from "./lib/stand-in.ts";
import { DOCS_FILE_PATH, NEXT_WEEK_PATH, POPOUT_PATH } from "./lib/stand-in.ts";

interface StoredState {
  profiles: { id: string; zoom?: unknown }[];
}

/** To a thousandth, as Chromium keeps a factor as a level and gives it back with a float's error. */
const rounded = (factor: number) => Math.round(factor * 1000) / 1000;

/**
 * The zoom factor of each page whose URL starts with `prefix`, or of the
 * overlay's document for `"overlay"`, in order, each to a thousandth.
 */
const zoomsOf = (app: ElectronApplication, prefix: string) =>
  app.evaluate(
    ({ webContents }, wanted) =>
      webContents
        .getAllWebContents()
        .filter((candidate) =>
          wanted === "overlay"
            ? candidate.mainFrame.name === "meru-overlay"
            : candidate.getURL().startsWith(wanted)
        )
        .map((candidate) => Math.round(candidate.getZoomFactor() * 1000) / 1000)
        .toSorted(),
    prefix
  );

/** Each page's URL and factor in the profile: what Chromium shows it at. */
const zoomsIn = (app: ElectronApplication, profileId: string) =>
  app.evaluate(
    ({ webContents, session }, partition) =>
      webContents
        .getAllWebContents()
        .filter(
          (candidate) =>
            candidate.session === session.fromPartition(partition) &&
            candidate.getURL() !== ""
        )
        .map((page) => ({ url: page.getURL(), factor: page.getZoomFactor() })),
    `persist:${profileId}`
  );

/**
 * `key` in the page whose URL starts with `target`, or the overlay's
 * document for `"overlay"`, as the system hands keys to it; `repeats` more
 * presses follow as the system repeats a held key.
 */
const press = (
  app: ElectronApplication,
  target: string,
  { keyCode, modifiers }: Key,
  repeats = 0
) =>
  app.evaluate(
    ({ webContents }, request) => {
      const page = webContents
        .getAllWebContents()
        .find((candidate) =>
          request.target === "overlay"
            ? candidate.mainFrame.name === "meru-overlay"
            : candidate.getURL().startsWith(request.target)
        );
      const send = (
        type: "keyDown" | "keyUp",
        held: NonNullable<KeyboardInputEvent["modifiers"]>
      ) => {
        page?.sendInputEvent({
          type,
          keyCode: request.keyCode,
          modifiers: held,
        });
      };

      send("keyDown", request.modifiers);

      for (let repeat = 0; repeat < request.repeats; repeat += 1) {
        send("keyDown", [...request.modifiers, "isautorepeat"]);
      }

      send("keyUp", request.modifiers);
    },
    { target, keyCode, modifiers, repeats }
  );

const tabs = (shell: Page) =>
  shell.getByRole("tablist", { name: "Tabs" }).getByRole("tab");

/** Selects the profile's tab at `index` in the sidebar, once it says so. */
const selectTab = async (shell: Page, index: number) => {
  await tabs(shell).nth(index).click();
  await expect(tabs(shell).nth(index)).toHaveAttribute("aria-selected", "true");
};

const storedZoom = async (userDataDir: string) => {
  const { profiles } = await readState<StoredState>(userDataDir);

  return Object.fromEntries(profiles.map(({ id, zoom }) => [id, zoom]));
};

/**
 * Profile one with Gmail, Calendar, selected, and Calendar's next week;
 * profile two with Gmail and Calendar, selected; `fields` added to profile
 * one.
 */
const seedTwoProfiles = (
  userDataDir: string,
  standIn: StandIn,
  fields: object = {}
) =>
  writeState(userDataDir, {
    profiles: [
      {
        id: "one",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          { id: "c1", app: "calendar", url: standIn.calendarUrl, title: "" },
          {
            id: "c2",
            app: "calendar",
            url: `${standIn.calendarUrl}${NEXT_WEEK_PATH.slice(1)}`,
            title: "",
          },
        ],
        selectedTabId: "c1",
        ...fields,
      },
      {
        id: "two",
        name: "Work",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          { id: "c3", app: "calendar", url: standIn.calendarUrl, title: "" },
        ],
        selectedTabId: "c3",
      },
    ],
    selectedProfileId: "one",
  });

test("Zoom In on one Calendar tab zooms every Calendar tab of its profile and no other profile's; Gmail keeps a factor of its own on the same host; each is kept and shown again after a relaunch", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedTwoProfiles(userDataDir, standIn);

  const app = await launchApp();
  const shell = await findPage(app, SHELL_URL);

  await findPage(app, standIn.calendarUrl);
  // Both of profile one's Calendar tabs given a page, the first selected again.
  await selectTab(shell, 2);
  await expect
    .poll(() => zoomsOf(app, standIn.calendarUrl))
    .toStrictEqual([1, 1]);
  await selectTab(shell, 1);

  await clickMenuItem(app, "view.zoomIn");
  await expect
    .poll(() => zoomsOf(app, standIn.calendarUrl))
    .toStrictEqual([1.1, 1.1]);

  // Gmail and Calendar are both served from 127.0.0.1, which Chromium's
  // zoom per host would give one factor.
  await selectTab(shell, 0);
  await clickMenuItem(app, "view.zoomOut");
  // Profile two's Gmail, which opens at launch, stays at 100%.
  await expect.poll(() => zoomsOf(app, standIn.url)).toStrictEqual([0.9, 1]);
  expect(await zoomsOf(app, standIn.calendarUrl)).toStrictEqual([1.1, 1.1]);

  await press(app, standIn.url, KEYS.profile(2));
  await expect
    .poll(() => zoomsOf(app, standIn.calendarUrl))
    .toStrictEqual([1, 1.1, 1.1]);
  await expect
    .poll(() => storedZoom(userDataDir))
    .toStrictEqual({ one: { calendar: 1.1, gmail: 0.9 }, two: undefined });

  await app.close();

  const again = await launchApp();
  const shellAgain = await findPage(again, SHELL_URL);

  await findPage(again, standIn.calendarUrl);
  await press(again, standIn.calendarUrl, KEYS.profile(1));
  // Until the switch reaches the shell, its tab 1 is profile two's Calendar,
  // already selected, so the click would pass and do nothing.
  await expect(
    shellAgain
      .getByRole("group", { name: "Profiles" })
      .getByRole("button", { name: /^Default(?:,|$)/u })
  ).toHaveAttribute("aria-pressed", "true");
  await findPage(again, standIn.url);
  await selectTab(shellAgain, 1);
  await expect
    .poll(() => zoomsOf(again, standIn.calendarUrl))
    .toStrictEqual([1, 1.1]);
  // Chromium shows each page at Meru's stored factor, and nothing else.
  const pages = await zoomsIn(again, "one");

  expect(
    pages
      .map(({ url, factor }) => [
        url.startsWith(standIn.calendarUrl) ? "calendar" : "gmail",
        rounded(factor),
      ])
      .toSorted()
  ).toStrictEqual([
    ["calendar", 1.1],
    ["gmail", 0.9],
  ]);
});

test("a page opens, wakes and moves at its app's factor; the keys zoom the selected tab from the sidebar, the inbox or the page, a held key steps once per repeat, and nothing zooms with Settings focused", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedTwoProfiles(userDataDir, standIn, {
    zoom: { calendar: 1.1, docs: 1.5 },
  });

  const app = await launchApp({ MERU_TEST_APP_URLS: standIn.appUrlsWithDocs });
  const shell = await findPage(app, SHELL_URL);

  await findPage(app, standIn.calendarUrl);
  await expect
    .poll(() => zoomsOf(app, standIn.calendarUrl))
    .toStrictEqual([1.1]);

  // Asleep it has no page; woken, its new page opens at Calendar's factor.
  await clickMenuItem(app, "tab.sleep");
  await expect.poll(() => zoomsOf(app, standIn.calendarUrl)).toStrictEqual([]);
  await clickMenuItem(app, "tab.reload");
  await expect
    .poll(() => zoomsOf(app, standIn.calendarUrl))
    .toStrictEqual([1.1]);
  // A navigation started while the woken page still loads aborts its load,
  // and Electron rejects the new one's promise with that failure.
  await expect
    .poll(() =>
      app.evaluate(
        ({ webContents }, prefix) =>
          webContents
            .getAllWebContents()
            .some(
              (candidate) =>
                candidate.getURL().startsWith(prefix) && candidate.isLoading()
            ),
        standIn.calendarUrl
      )
    )
    .toBe(false);

  // A Calendar tab showing a Docs page takes Docs' factor while it does.
  const docs = `${standIn.docsUrl}${DOCS_FILE_PATH.slice(1)}`;

  await app.evaluate(
    ({ webContents }, { from, to }) =>
      webContents
        .getAllWebContents()
        .find((candidate) => candidate.getURL().startsWith(from))
        ?.loadURL(to),
    { from: standIn.calendarUrl, to: docs }
  );
  await expect.poll(() => zoomsOf(app, docs)).toStrictEqual([1.5]);
  await app.evaluate(
    ({ webContents }, { from, to }) =>
      webContents
        .getAllWebContents()
        .find((candidate) => candidate.getURL().startsWith(from))
        ?.loadURL(to),
    { from: docs, to: standIn.calendarUrl }
  );
  await expect
    .poll(() => zoomsOf(app, standIn.calendarUrl))
    .toStrictEqual([1.1]);

  // The sidebar's keys reach main as the menu's.
  await tabs(shell).nth(1).focus();
  await clickMenuItem(app, "view.zoomIn", SHELL_URL);
  await expect
    .poll(() => zoomsOf(app, standIn.calendarUrl))
    .toStrictEqual([1.25]);
  expect(await zoomsOf(app, SHELL_URL)).toStrictEqual([1]);

  await clickMenuItem(app, "inbox.toggle");
  await findOverlayDocument(app);
  await press(app, "overlay", KEYS.zoomOut);
  await expect
    .poll(() => zoomsOf(app, standIn.calendarUrl))
    .toStrictEqual([1.1]);
  expect([
    await zoomsOf(app, "overlay"),
    await zoomsOf(app, SHELL_URL),
  ]).toStrictEqual([[1], [1]]);
  await clickMenuItem(app, "inbox.toggle");

  await press(app, standIn.calendarUrl, KEYS.zoomIn, 2);
  await expect
    .poll(() => zoomsOf(app, standIn.calendarUrl))
    .toStrictEqual([1.75]);

  const settings = await openSettings(app);

  await emitSettingsFocus(app, "focus");
  await clickMenuItem(app, "view.zoomIn", settings.url());
  await clickMenuItem(app, "view.resetZoom", settings.url());
  await expect
    .poll(() => storedZoom(userDataDir))
    .toStrictEqual({ one: { calendar: 1.75, docs: 1.5 }, two: undefined });
  expect([
    await zoomsOf(app, standIn.calendarUrl),
    await zoomsOf(app, settings.url()),
  ]).toStrictEqual([[1.75], [1]]);
});

test("the keypad's plus and minus with Command or Ctrl zoom the selected tab from its page, the overlay and the main window's shell", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedTwoProfiles(userDataDir, standIn);

  const app = await launchApp();

  await findPage(app, SHELL_URL);
  await findPage(app, standIn.calendarUrl);

  await press(app, standIn.calendarUrl, KEYS.keypadZoomIn);
  await expect
    .poll(() => zoomsOf(app, standIn.calendarUrl))
    .toStrictEqual([1.1]);

  await clickMenuItem(app, "inbox.toggle");
  await findOverlayDocument(app);
  await press(app, "overlay", KEYS.keypadZoomOut);
  await expect.poll(() => zoomsOf(app, standIn.calendarUrl)).toStrictEqual([1]);
  await clickMenuItem(app, "inbox.toggle");

  // The shell's keys reach main as the menu's, here its hidden items'.
  const hidden = await app.evaluate(({ Menu }) =>
    ["view.zoomInKeypad", "view.zoomOutKeypad"].map((id) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById(id);

      return [item?.accelerator, item?.visible, item?.enabled];
    })
  );

  expect(hidden).toStrictEqual([
    ["CommandOrControl+numadd", false, true],
    ["CommandOrControl+numsub", false, true],
  ]);

  // On macOS a key sent into a page never reaches the menu, a shown item's
  // no more than a hidden one's, so the item is clicked as its key would.
  await (process.platform === "darwin"
    ? clickMenuItem(app, "view.zoomInKeypad", SHELL_URL)
    : press(app, SHELL_URL, KEYS.keypadZoomIn));

  try {
    await expect
      .poll(() => zoomsOf(app, standIn.calendarUrl))
      .toStrictEqual([1.1]);
  } finally {
    // For the architect, who reads on CI whether a hidden item's key works
    // there (spec b3, Fact 2).
    console.log(
      `zoom e2e on ${process.platform}: the keypad's plus in the main window's shell (${process.platform === "darwin" ? "its hidden item clicked" : "the key sent to the shell"}) left Calendar at ${JSON.stringify(await zoomsOf(app, standIn.calendarUrl))}, expected [1.1]`
    );
  }

  expect(await zoomsOf(app, SHELL_URL)).toStrictEqual([1]);
});

test("the free version zooms Gmail's tab and keeps its factor", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  // A trial the stand-in remembers as ended, so the run is free.
  await writeFile(
    path.join(userDataDir, "entitlement-stub.json"),
    JSON.stringify({ trialStartedAt: Date.now() - 15 * DAY, licenses: {} })
  );

  const app = await launchApp(NO_TRIAL);

  await findPage(app, SHELL_URL);
  await expect
    .poll(() =>
      app.evaluate(
        () =>
          (
            Reflect.get(globalThis, "meruTestEntitlement") as {
              snapshot: () => { status: string };
            }
          ).snapshot().status
      )
    )
    .toBe("trialEnded");
  await findPage(app, standIn.url);
  await clickMenuItem(app, "view.zoomIn");
  await expect.poll(() => zoomsOf(app, standIn.url)).toStrictEqual([1.1]);
  await expect
    .poll(async () =>
      Object.values(await storedZoom(userDataDir)).filter(Boolean)
    )
    .toStrictEqual([{ gmail: 1.1 }]);
});

test("Gmail's pop-out opens at the profile's Gmail factor, Zoom In's key in it zooms Gmail's tab with it, and a pop-up on another site stays at 100%, its keys zooming nothing", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "one",
        name: "Default",
        tabs: [{ id: "gmail", app: "gmail", url: standIn.url, title: "" }],
        selectedTabId: "gmail",
        zoom: { gmail: 1.1 },
      },
    ],
    selectedProfileId: "one",
  });

  const app = await launchApp();
  const gmail = await findPage(app, standIn.url);
  const popoutUrl = `${standIn.url}${POPOUT_PATH.slice(1)}`;

  await gmail.getByRole("button", { name: "Pop out compose" }).click();
  await findPage(app, popoutUrl);
  await gmail.getByRole("link", { name: "Open a pop-up" }).click();
  await findPage(app, standIn.popupUrl);

  expect([
    await zoomsOf(app, popoutUrl),
    await zoomsOf(app, standIn.popupUrl),
  ]).toStrictEqual([[1.1], [1]]);

  // Gmail's tab and its pop-out, whose URL starts with the tab's. The key
  // reaches main from the pop-out on every platform, though Windows and
  // Linux give it no menu.
  await press(app, popoutUrl, KEYS.zoomIn);
  await expect
    .poll(() => zoomsOf(app, standIn.url))
    .toStrictEqual([1.25, 1.25]);

  // The menu acts on the window with the keys, which on Windows and Linux
  // is the pop-up, just opened; a key in the pop-out names it.
  await press(app, standIn.popupUrl, KEYS.zoomIn);
  await press(app, standIn.popupUrl, KEYS.resetZoom);
  await press(app, popoutUrl, KEYS.zoomIn);
  await expect.poll(() => zoomsOf(app, standIn.url)).toStrictEqual([1.5, 1.5]);
  expect([
    await zoomsOf(app, standIn.popupUrl),
    await storedZoom(userDataDir),
  ]).toStrictEqual([[1], { one: { gmail: 1.5 } }]);
});

/** Marks every page of the stand-in, so a reload shows as a mark gone. */
const markPages = (app: ElectronApplication, prefix: string) =>
  app.evaluate(
    ({ webContents }, wanted) =>
      Promise.all(
        webContents
          .getAllWebContents()
          .filter((candidate) => candidate.getURL().startsWith(wanted))
          .map((page) =>
            page.executeJavaScript("window.meruTestMark = true; true")
          )
      ),
    prefix
  );

/** Whether each page whose URL starts with `prefix` keeps its mark, by URL. */
const marksOf = (app: ElectronApplication, prefix: string) =>
  app.evaluate(
    async ({ webContents }, wanted) =>
      Object.fromEntries(
        await Promise.all(
          webContents
            .getAllWebContents()
            .filter((candidate) => candidate.getURL().startsWith(wanted))
            .map(async (page) => [
              page.getURL().slice(wanted.length),
              (await page.executeJavaScript(
                "window.meruTestMark === true"
              )) as boolean,
            ])
        )
      ),
    prefix
  );

test("in Gmail's pop-out Reopen Closed Tab's key reopens the closed tab, and Close Tab's and Reload's keys leave the main window as it was", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeState(userDataDir, {
    profiles: [
      {
        id: "one",
        name: "Default",
        tabs: [
          { id: "gmail", app: "gmail", url: standIn.url, title: "" },
          { id: "c1", app: "calendar", url: standIn.calendarUrl, title: "" },
          {
            id: "c2",
            app: "calendar",
            url: `${standIn.calendarUrl}${NEXT_WEEK_PATH.slice(1)}`,
            title: "",
          },
        ],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "one",
  });

  const app = await launchApp();
  const shell = await findPage(app, SHELL_URL);
  const gmail = await findPage(app, standIn.url);
  const popoutUrl = `${standIn.url}${POPOUT_PATH.slice(1)}`;

  await gmail.getByRole("button", { name: "Pop out compose" }).click();
  await findPage(app, popoutUrl);

  await selectTab(shell, 2);
  await clickMenuItem(app, "tab.close");
  await expect(tabs(shell)).toHaveCount(2);
  await selectTab(shell, 1);
  await findPage(app, standIn.calendarUrl);
  await markPages(app, standIn.calendarUrl);

  await press(app, popoutUrl, KEYS.closeTab);
  await press(app, popoutUrl, KEYS.reload);
  await press(app, popoutUrl, KEYS.reopenClosedTab);

  // The reopened tab, selected, marks that every key before it was heard.
  await expect(tabs(shell)).toHaveCount(3);
  await expect(tabs(shell).nth(2)).toHaveAttribute("aria-selected", "true");
  expect(await marksOf(app, standIn.calendarUrl)).toMatchObject({ "": true });
});

const zoomItemsEnabled = (app: ElectronApplication) =>
  app.evaluate(({ Menu }) =>
    ["view.resetZoom", "view.zoomIn", "view.zoomOut"].map(
      (id) => Menu.getApplicationMenu()?.getMenuItemById(id)?.enabled
    )
  );

test("with the selected Calendar tab asleep, Actual Size, Zoom In and Zoom Out are disabled and change no factor; woken, they are enabled again", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await seedTwoProfiles(userDataDir, standIn, { zoom: { calendar: 1.1 } });

  const app = await launchApp();

  await findPage(app, standIn.calendarUrl);
  await expect
    .poll(() => zoomItemsEnabled(app))
    .toStrictEqual([true, true, true]);

  await clickMenuItem(app, "tab.sleep");
  await expect
    .poll(() => zoomItemsEnabled(app))
    .toStrictEqual([false, false, false]);

  await clickMenuItem(app, "view.zoomIn");
  await clickMenuItem(app, "view.resetZoom");
  await clickMenuItem(app, "tab.sleep");
  await expect
    .poll(() => zoomItemsEnabled(app))
    .toStrictEqual([true, true, true]);
  await expect
    .poll(() => zoomsOf(app, standIn.calendarUrl))
    .toStrictEqual([1.1]);
  expect(await storedZoom(userDataDir)).toStrictEqual({
    one: { calendar: 1.1 },
    two: undefined,
  });
});

/**
 * A notch of the wheel up with Control held over the page whose URL starts
 * with `target`. Electron sends each wheel event twice, the second with
 * `phaseEnded`, no delta and the same ticks, and Chromium zooms once per
 * whole tick it sums (`WebContentsImpl::HandleWheelEvent`), so half a tick
 * each is the one notch a real wheel gives.
 */
const wheelWithControl = (app: ElectronApplication, target: string) =>
  app.evaluate(({ webContents }, prefix) => {
    webContents
      .getAllWebContents()
      .find((candidate) => candidate.getURL().startsWith(prefix))
      ?.sendInputEvent({
        type: "mouseWheel",
        x: 100,
        y: 100,
        deltaX: 0,
        deltaY: 120,
        wheelTicksY: 0.5,
        modifiers: ["control"],
      });
  }, target);

test("Control with the wheel over Gmail's tab or its pop-out zooms Gmail on Windows and Linux and nothing on macOS, and a pinch zooms the picture from 100% to 300% and leaves the factor", async ({
  app,
  standIn,
}) => {
  const gmail = await findPage(app, standIn.url);
  const popoutUrl = `${standIn.url}${POPOUT_PATH.slice(1)}`;

  await gmail.getByRole("button", { name: "Pop out compose" }).click();
  await findPage(app, popoutUrl);

  await app.evaluate(({ webContents }) => {
    Reflect.set(globalThis, "meruTestZoomChanges", 0);

    for (const contents of webContents.getAllWebContents()) {
      contents.on("zoom-changed", () => {
        Reflect.set(
          globalThis,
          "meruTestZoomChanges",
          Number(Reflect.get(globalThis, "meruTestZoomChanges")) + 1
        );
      });
    }
  });
  await wheelWithControl(app, standIn.url);
  await wheelWithControl(app, popoutUrl);
  // Zoom In's key after the wheel: one step from 100% on macOS, a third
  // elsewhere.
  await press(app, popoutUrl, KEYS.zoomIn);
  const expected = process.platform === "darwin" ? 1.1 : 1.5;

  try {
    await expect
      .poll(() => zoomsOf(app, standIn.url))
      .toStrictEqual([expected, expected]);
  } finally {
    // For the architect, who reads on CI whether the wheel reaches
    // Chromium's zoom there (spec b3, Fact 1).
    console.log(
      `zoom e2e on ${process.platform}: Control with the wheel over Gmail's tab and its pop-out, one notch each (${String(await app.evaluate(() => Reflect.get(globalThis, "meruTestZoomChanges")))} zoom-changed events), then Zoom In, left them at ${JSON.stringify(await zoomsOf(app, standIn.url))}, expected ${expected}`
    );
  }

  const cdp = await gmail.context().newCDPSession(gmail);
  const scale = () => gmail.evaluate(() => window.visualViewport?.scale ?? 0);

  await cdp.send("Input.synthesizePinchGesture", {
    x: 100,
    y: 100,
    scaleFactor: 5,
  });
  await expect.poll(scale).toBeCloseTo(3, 1);
  await cdp.send("Input.synthesizePinchGesture", {
    x: 100,
    y: 100,
    scaleFactor: 0.1,
  });
  await expect.poll(scale).toBeCloseTo(1, 1);
  expect(await zoomsOf(app, standIn.url)).toStrictEqual([expected, expected]);
});
