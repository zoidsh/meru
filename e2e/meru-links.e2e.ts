// Meru links and web links handed to Meru, through the stand-in for macOS's
// `open-url` and through a real second launch's arguments, as the email
// links' suite hands them; no build under test claims a scheme. Each
// profile's feed names its address, as Gmail's title does.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import type { ElectronApplication } from "@playwright/test";

import { DAY } from "#core/entitlement.ts";

import {
  NO_TRIAL,
  chooseContextMenuItem,
  expect,
  findOverlayDocument,
  findPage,
  openContextMenu,
  readOpenedExternally,
  readState,
  shownViews,
  test,
  writeState,
} from "./lib/app.ts";
import { launchWithMail, profileTab } from "./lib/settings.ts";
import {
  CALENDAR_EVENT_PATH,
  CALENDAR_TITLE,
  DOCS_FILE_PATH,
  DOCS_TITLE,
  NEXT_WEEK_PATH,
  STAND_IN_TITLE,
  listing,
} from "./lib/stand-in.ts";
import type { StandIn } from "./lib/stand-in.ts";

const HOME_ID = "FMfcgzQhVWzcNswCzNbqBmBjxGmZBbbV";
const WORK_ID = "KtbxLzGLqQrBsJpCWdqHLDhgRxMWJrtVNq";

/** Hands `url` in as macOS's `open-url` does. */
const openUrl = (app: ElectronApplication, url: string) =>
  app.evaluate(({ app: electron }, link) => {
    electron.emit("open-url", { preventDefault: () => false }, link);
  }, url);

const openLink = (url: string) => `meru://open?url=${encodeURIComponent(url)}`;

const readLog = (userDataDir: string) =>
  readFile(path.join(userDataDir, "logs", "main.log"), "utf-8").catch(() => "");

/** The address of each Gmail page in the profile's session. */
const gmailUrls = (app: ElectronApplication, standIn: StandIn, id: string) =>
  app.evaluate(
    ({ session, webContents }, { partition, gmail }) =>
      webContents
        .getAllWebContents()
        .filter(
          (contents) =>
            contents.session === session.fromPartition(partition) &&
            contents.getURL().startsWith(gmail)
        )
        .map((contents) => contents.getURL()),
    { partition: `persist:${id}`, gmail: standIn.url }
  );

/** The profile's tabs other than Gmail's, by app and address. */
const tabsOf = async (userDataDir: string, profileId: string) => {
  const { profiles } = await readState<{
    profiles: { id: string; tabs?: { app: string; url: string }[] }[];
  }>(userDataDir);
  const tabs = profiles.find(({ id }) => id === profileId)?.tabs ?? [];

  return tabs
    .filter(({ app }) => app !== "gmail")
    .map(({ app, url }) => `${app} ${url}`);
};

/** Home and Work, each signed in to its own address, Home selected. */
const launchSignedIn = async (
  launchApp: () => Promise<ElectronApplication>,
  userDataDir: string,
  standIn: StandIn
) => {
  const { app, shell } = await launchWithMail(launchApp, userDataDir, standIn, [
    {
      id: "home",
      name: "Home",
      feed: { ...listing("1"), address: "home@example.org" },
    },
    {
      id: "work",
      name: "Work",
      feed: { ...listing("2"), address: "work@example.com" },
    },
  ]);

  // The addresses are read with the counts.
  await expect(profileTab(shell, "Work")).toHaveAccessibleName(
    "Work, 1 unread message"
  );
  await expect(profileTab(shell, "Home")).toHaveAccessibleName(
    "Home, 1 unread message"
  );

  return { app, shell, overlay: await findOverlayDocument(app) };
};

test("a Meru link to a message shows it in the Gmail of the profile signed in to its address, from open-url and from a second launch", async ({
  launchApp,
  spawnApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell } = await launchSignedIn(launchApp, userDataDir, standIn);

  // As v3's Copy Message Link wrote it, the address in any case.
  await openUrl(app, `meru://Work@Example.com/message/${WORK_ID}`);

  await expect
    .poll(() => gmailUrls(app, standIn, "work"))
    .toStrictEqual([`${standIn.url}#inbox/${WORK_ID}`]);
  await expect(profileTab(shell, "Work")).toHaveAttribute(
    "aria-pressed",
    "true"
  );

  expect(
    await spawnApp([`meru://home@example.org/message/${HOME_ID}`]).exited
  ).toBe(0);
  await expect
    .poll(() => gmailUrls(app, standIn, "home"))
    .toStrictEqual([`${standIn.url}#inbox/${HOME_ID}`]);
  await expect(profileTab(shell, "Home")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  expect(await gmailUrls(app, standIn, "work")).toStrictEqual([
    `${standIn.url}#inbox/${WORK_ID}`,
  ]);
});

test("a Meru link for an account no profile is signed in to opens nothing and says so", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, overlay } = await launchSignedIn(
    launchApp,
    userDataDir,
    standIn
  );

  await openUrl(app, `meru://someone@else.example/message/${HOME_ID}`);

  await expect(
    overlay.getByText("Meru couldn't find the account for that link.", {
      exact: true,
    })
  ).toBeVisible();
  expect(await gmailUrls(app, standIn, "home")).toStrictEqual([standIn.url]);
});

test("an open link and a web link to a view of Gmail show it in the profile's Gmail, and a link that signs out, redirects, downloads, copies or names a page no app lists opens nothing anywhere, saying so once", async ({
  launchApp,
  spawnApp,
  userDataDir,
  standIn,
}) => {
  const { app, overlay } = await launchSignedIn(
    () => launchApp({ MERU_TEST_APP_URLS: standIn.appUrlsWithDocs }),
    userDataDir,
    standIn
  );
  const doc = `${standIn.docsUrl}${DOCS_FILE_PATH.slice(1)}`;
  const before = await tabsOf(userDataDir, "home");
  const workBefore = await tabsOf(userDataDir, "work");
  const windows = app.windows().length;
  const hostile = [
    // Gmail's sign-out and its redirector, on its own origin.
    openLink(`${standIn.url}mail/logout?hl=en`),
    openLink(`${standIn.url}url?q=https://example.com/`),
    `${standIn.url}url?q=https://example.com/`,
    // Other apps' pages no list holds: a new event drafted from the link,
    // an export, a copy, a download and Meet's redirector.
    openLink(`${standIn.calendarUrl}calendar/render?action=TEMPLATE&text=x`),
    doc.replace("/edit", "/export?format=pdf"),
    openLink(doc.replace("/edit", "/copy")),
    `${standIn.driveUrl}uc?export=download&id=x`,
    `${standIn.meetUrl}linkredirect?dest=https://example.com/`,
    // Google's Add another account, a site Meru does not show, a link inside
    // a link and a command of Meru's.
    openLink(new URL("/AddSession", standIn.signInUrl).href),
    openLink("https://example.com/"),
    openLink(openLink(`${standIn.url}mail/u/1/#inbox`)),
    `meru://work@example.com/open?url=${encodeURIComponent(`${standIn.url}mail/u/1/`)}&then=settings`,
    "meru://work@example.com/settings",
    "https://example.com/",
  ];

  for (const link of hostile) {
    // oxlint-disable-next-line no-await-in-loop -- one link after another, as they come
    await openUrl(app, link);
  }

  // Each refusal is logged once it is answered.
  await expect
    .poll(() =>
      readLog(userDataDir).then(
        (log) => log.split("incoming-link-refused").length - 1
      )
    )
    .toBe(hostile.length);
  // One notice for them all, however many came; a malformed or unknown
  // Meru link among them says nothing.
  await expect(
    overlay
      .getByRole("region", { name: "Notifications" })
      .getByText("Meru couldn't open that link.", { exact: true })
  ).toHaveCount(1);
  expect(await gmailUrls(app, standIn, "home")).toStrictEqual([standIn.url]);
  expect(await gmailUrls(app, standIn, "work")).toStrictEqual([standIn.url]);
  expect(await tabsOf(userDataDir, "home")).toStrictEqual(before);
  expect(await tabsOf(userDataDir, "work")).toStrictEqual(workBefore);
  expect(app.windows()).toHaveLength(windows);
  expect(await readOpenedExternally(app)).toStrictEqual([]);

  await openUrl(
    app,
    // Gmail's commands are dropped, so the link shows the view alone.
    `meru://work@example.com/open?url=${encodeURIComponent(`${standIn.url}mail/u/1/?logout#starred`)}`
  );
  await expect
    .poll(() => gmailUrls(app, standIn, "work"))
    .toStrictEqual([`${standIn.url}mail/u/1/#starred`]);

  // A second launch's web link, as the system sends one to its browser, in
  // the profile selected now.
  expect(
    await spawnApp([`${standIn.url}mail/u/1/?view=cm&to=a@example.com#sent`])
      .exited
  ).toBe(0);
  await expect
    .poll(() => gmailUrls(app, standIn, "work"))
    .toStrictEqual([`${standIn.url}mail/u/1/#sent`]);
  expect(await gmailUrls(app, standIn, "home")).toStrictEqual([standIn.url]);
  expect(await tabsOf(userDataDir, "work")).toStrictEqual(workBefore);
  expect(await readOpenedExternally(app)).toStrictEqual([]);

  // Gmail's bare origin, as people type it, opens Gmail as `/mail/` does.
  await openUrl(app, `${standIn.url}?hl=en`);
  await expect
    .poll(() => gmailUrls(app, standIn, "work"))
    .toStrictEqual([`${standIn.url}mail/`]);
});

test("a Calendar event link opens in a Calendar tab of the profile its address names, and a Docs file link in a Docs tab of the selected one, each without the parameters its page does not keep", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app, shell } = await launchSignedIn(
    () => launchApp({ MERU_TEST_APP_URLS: standIn.appUrlsWithDocs }),
    userDataDir,
    standIn
  );
  const event = `${standIn.calendarUrl}${CALENDAR_EVENT_PATH.slice(1)}?eid=NmJpM2xzcDVhYjZo`;
  const doc = `${standIn.docsUrl}${DOCS_FILE_PATH.slice(1)}`;

  await openUrl(
    app,
    `meru://work@example.com/open?url=${encodeURIComponent(`${event}&action=RESPOND&rst=1`)}`
  );
  await expect
    .poll(() => tabsOf(userDataDir, "work"))
    .toStrictEqual([`calendar ${event}`]);
  await expect(profileTab(shell, "Work")).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(
    shell.getByRole("tab", { name: CALENDAR_TITLE })
  ).toHaveAttribute("aria-selected", "true");

  await openUrl(app, `${doc}?usp=sharing`);
  await expect
    .poll(() => tabsOf(userDataDir, "work"))
    .toStrictEqual([`calendar ${event}`, `docs ${doc}`]);
  await expect(shell.getByRole("tab", { name: DOCS_TITLE })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  expect(await tabsOf(userDataDir, "home")).toStrictEqual([]);
  expect(await readOpenedExternally(app)).toStrictEqual([]);
});

test("a Meru link to a Calendar page loads in the profile's Calendar links tab rather than a new one", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const week = `${standIn.calendarUrl}${NEXT_WEEK_PATH.slice(1)}`;
  const event = `${standIn.calendarUrl}${CALENDAR_EVENT_PATH.slice(1)}?eid=NmJpM2xzcDVhYjZo`;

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
            url: week,
            title: CALENDAR_TITLE,
            opensLinks: true,
          },
        ],
        selectedTabId: "gmail",
      },
    ],
    selectedProfileId: "p",
  });

  const app = await launchApp();

  await findPage(app, standIn.url);
  await openUrl(app, openLink(event));

  await expect
    .poll(() => shownViews(app))
    .toStrictEqual([{ url: event, partition: "persist:p" }]);
  await expect
    .poll(() => tabsOf(userDataDir, "p"))
    .toStrictEqual([`calendar ${event}`]);
});

test("without Meru Pro a Meru link and a web link open nothing, each saying so in a toast with Upgrade", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  await writeFile(
    path.join(userDataDir, "entitlement-stub.json"),
    JSON.stringify({ licenses: {}, trialStartedAt: Date.now() - 15 * DAY })
  );

  // One profile, as the free version keeps; Meru Pro is asked before any
  // feed is read.
  const { app } = await launchWithMail(
    () => launchApp(NO_TRIAL),
    userDataDir,
    standIn,
    [
      {
        id: "home",
        name: "Home",
        feed: { ...listing("1"), address: "home@example.org" },
      },
    ]
  );
  const overlay = await findOverlayDocument(app);

  await expect.poll(() => gmailUrls(app, standIn, "home")).toHaveLength(1);

  const notices = overlay.getByRole("region", { name: "Notifications" });

  await openUrl(app, `meru://home@example.org/message/${HOME_ID}`);
  await expect(
    notices.getByText("Opening Meru links needs Meru Pro.", { exact: true })
  ).toBeVisible();
  await expect(notices.getByRole("button", { name: "Upgrade" })).toBeVisible();

  await openUrl(app, `${standIn.url}mail/u/1/#sent`);
  await expect(
    notices.getByText("Opening links sent to Meru needs Meru Pro.", {
      exact: true,
    })
  ).toBeVisible();

  // Another app's page, which the free version's Gmail alone cannot show,
  // reads the same, once the first notice has gone from the region, as a
  // replaced notice stays a moment while it leaves.
  const meruLinksPro = notices.getByText("Opening Meru links needs Meru Pro.", {
    exact: true,
  });

  await expect(meruLinksPro).toHaveCount(0);
  await openUrl(app, openLink(`${standIn.calendarUrl}calendar/r/week`));
  await expect(meruLinksPro).toBeVisible();

  expect(await gmailUrls(app, standIn, "home")).toStrictEqual([standIn.url]);
});

test("Copy Message Link in Gmail's page menu copies the message's Meru link, Share on macOS shares it, and neither is offered off a message", async ({
  launchApp,
  userDataDir,
  standIn,
}) => {
  const { app } = await launchWithMail(launchApp, userDataDir, standIn, [
    {
      id: "home",
      name: "Home",
      feed: { ...listing("1"), address: "Home@Example.org" },
    },
  ]);
  const gmail = await findPage(app, standIn.url);
  const heading = gmail.getByRole("heading", { name: STAND_IN_TITLE });
  const menuOnHeading = async () => {
    const { items } = await openContextMenu(app, () =>
      heading.click({ button: "right" })
    );

    return items;
  };

  await gmail.evaluate((id) => {
    location.hash = `#search/plans/${id}`;
  }, HOME_ID);
  // Offered once the feed has named the account.
  await expect.poll(menuOnHeading).toContain("Copy Message Link");
  expect(await menuOnHeading()).toStrictEqual(
    process.platform === "darwin"
      ? [
          "Copy Message Link",
          `Share shares meru://home@example.org/message/${HOME_ID}`,
          "—",
          "Inspect Element",
        ]
      : ["Select All", "—", "Copy Message Link", "—", "Inspect Element"]
  );

  await chooseContextMenuItem(app, "Copy Message Link");
  await expect
    .poll(() =>
      app.evaluate(
        () => Reflect.get(globalThis, "meruTestClipboard") as string[]
      )
    )
    .toStrictEqual([`meru://home@example.org/message/${HOME_ID}`]);

  await gmail.evaluate(() => {
    location.hash = "#inbox";
  });
  await expect.poll(menuOnHeading).not.toContain("Copy Message Link");
  const offMessage = await menuOnHeading();

  expect(offMessage.filter((item) => item.startsWith("Share"))).toStrictEqual(
    []
  );
});
