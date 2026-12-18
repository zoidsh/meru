import { describe, expect, it } from "vitest";

import { APPS, standInApps } from "./apps.ts";
import {
  messageHash,
  messageIdOf,
  messageLink,
  readIncomingLink,
} from "./meru-link.ts";

const ID = "FMfcgzQhVWzcNswCzNbqBmBjxGmZBbbV";
const HEX = "18c2f0a9b4d7e6f1";
const CALENDAR = "https://calendar.google.com/calendar/r/week";
const INBOX = "https://mail.google.com/mail/u/1/#inbox";
const open = (url: string) => `meru://open?url=${encodeURIComponent(url)}`;

const read = (url: string) => readIncomingLink(url, APPS);

describe(readIncomingLink, () => {
  it.each([
    [
      `meru://ana@example.com/message/${ID}`,
      { kind: "message", address: "ana@example.com", messageId: ID },
    ],
    [
      `meru://Ana.Smith@Example.COM/message/${HEX}/`,
      { kind: "message", address: "ana.smith@example.com", messageId: HEX },
    ],
    [
      `meru://ana%40example.com/message/${ID}`,
      { kind: "message", address: "ana@example.com", messageId: ID },
    ],
    [open(INBOX), { kind: "open", url: INBOX, web: false }],
    [
      `meru://ana@example.com/open/?url=${encodeURIComponent(INBOX)}`,
      { kind: "open", url: INBOX, web: false, address: "ana@example.com" },
    ],
    [
      open("https://mail.google.com/mail/"),
      { kind: "open", url: "https://mail.google.com/mail/", web: false },
    ],
    [
      open(`https://mail.google.com/mail/u/0/#search/plans/${ID}`),
      {
        kind: "open",
        url: `https://mail.google.com/mail/u/0/#search/plans/${ID}`,
        web: false,
      },
    ],
    [INBOX, { kind: "open", url: INBOX, web: true }],
    [
      "http://mail.google.com/mail/u/2/#starred",
      {
        kind: "open",
        url: "https://mail.google.com/mail/u/2/#starred",
        web: true,
      },
    ],
    [
      "mailto:ana@example.com",
      { kind: "mailto", url: "mailto:ana@example.com" },
    ],
  ])("reads %s", (url, expected) => {
    expect(read(url)).toStrictEqual(expected);
  });

  it.each([
    "#settings/accounts",
    "#inbox?compose=new",
    `#inbox/${ID}?compose=new`,
    "#compose=new",
    "#search/x",
  ])(
    "opens Gmail without %j, which names neither a view nor a message",
    (hash) => {
      expect(read(`https://mail.google.com/mail/u/0/${hash}`)).toStrictEqual({
        kind: "open",
        url: "https://mail.google.com/mail/u/0/",
        web: true,
      });
    }
  );

  it.each([
    "https://mail.google.com/",
    "https://mail.google.com",
    "https://mail.google.com/?logout",
    "https://mail.google.com?view=cm&to=a@b.example",
    "https://mail.google.com/#sent",
    "http://mail.google.com/",
    "http://mail.google.com?hl=en",
  ])(
    "opens Gmail's bare origin %s as /mail/, keeping no parameter or hash",
    (url) => {
      expect(read(url)).toStrictEqual({
        kind: "open",
        url: "https://mail.google.com/mail/",
        web: true,
      });
    }
  );

  it("opens Gmail's bare origin named by an open link as /mail/ too", () => {
    expect(read(open("https://mail.google.com/"))).toStrictEqual({
      kind: "open",
      url: "https://mail.google.com/mail/",
      web: false,
    });
  });

  it.each([
    "?logout",
    "?view=cm&to=a@b.example",
    "?ui=2&view=att&th=x",
    "?view=lg&permmsgid=x",
  ])("opens Gmail without %j, since it keeps no parameter", (query) => {
    expect(
      read(`https://mail.google.com/mail/u/0/${query}#sent`)
    ).toStrictEqual({
      kind: "open",
      url: "https://mail.google.com/mail/u/0/#sent",
      web: true,
    });
  });

  it.each([
    // Not Meru's, or not exactly its scheme.
    ["ftp://example.com/", "scheme"],
    [`MERU://ana@example.com/message/${ID}`, "scheme"],
    [`meru:ana@example.com/message/${ID}`, "scheme"],
    // oxlint-disable-next-line no-script-url -- the hostile input refused
    ["javascript:alert(1)", "scheme"],
    // Shapes v3 never wrote.
    ["meru://", "route"],
    [`meru://message/${ID}`, "route"],
    [`meru://ana@example.com/message`, "route"],
    [`meru://ana@example.com/message/${ID}/more`, "route"],
    ["meru://ana@example.com/settings", "route"],
    ["meru://ana@example.com/sign-out", "route"],
    [`meru://open/x?url=${encodeURIComponent(INBOX)}`, "route"],
    // Addresses that are none.
    [`meru://ana@@example.com/message/${ID}`, "address"],
    [`meru://@example.com/message/${ID}`, "address"],
    [`meru://ana@localhost/message/${ID}`, "address"],
    [`meru://ana@exa%2Fmple.com/message/${ID}`, "address"],
    [`meru://ana@ex%ZZample.com/message/${ID}`, "address"],
    [`meru://${"a".repeat(250)}@example.com/message/${ID}`, "address"],
    // Ids Gmail never gives.
    [`meru://ana@example.com/message/short`, "message-id"],
    [`meru://ana@example.com/message/${"a".repeat(101)}`, "message-id"],
    [`meru://ana@example.com/message/${ID.slice(0, 20)}-${ID}`, "message-id"],
    [`meru://ana@example.com/message/%2E%2E%2F${ID}`, "message-id"],
    [`meru://ana@example.com/message/${ID}?compose=new`, "query"],
    // What open will not take.
    ["meru://open", "query"],
    ["meru://open?url=", "malformed"],
    ["meru://open?url=not%20a%20url", "malformed"],
    [
      `meru://open?url=${encodeURIComponent("https://exa mple.com/")}`,
      "malformed",
    ],
    [`${open(INBOX)}&url=${encodeURIComponent(INBOX)}`, "query"],
    [`${open(INBOX)}&then=settings`, "query"],
    [`meru://open?link=${encodeURIComponent(INBOX)}`, "query"],
    // Gmail's sign-out and redirector on its origin, and pages no app lists.
    [open("https://mail.google.com/mail/logout?hl=en"), "not-app-path"],
    [
      open("https://mail.google.com/url?q=https://example.com/"),
      "not-app-path",
    ],
    [open("https://mail.google.com/u/0/"), "not-app-path"],
    [open("https://mail.google.com/mail"), "not-app-path"],
    [open("https://mail.google.com/mail/u/0"), "not-app-path"],
    [open("https://mail.google.com/mail/u/x/"), "not-app-path"],
    [open("https://mail.google.com/mail/u/0/feed/atom"), "not-app-path"],
    [open("https://mail.usercontent.google.com/mail/u/0/"), "not-app-path"],
    [
      open("https://meet.google.com/linkredirect?dest=https://example.com/"),
      "not-app-path",
    ],
    [open("https://docs.google.com/spreadsheets/d/x/edit"), "not-app-path"],
    ["http://mail.google.com/mail/logout?hl=en", "not-app-path"],
    ["https://drive.google.com/uc?export=download&id=x", "not-app-path"],
    [open("https://example.com/"), "not-google-app"],
    [open("https://evil.example/calendar.google.com/"), "not-google-app"],
    [open("https://calendar.google.com.evil.example/"), "not-google-app"],
    [open("https://ana@calendar.google.com/"), "not-google-app"],
    [open("http://calendar.google.com/"), "not-google-app"],
    [open("https://accounts.google.com/AddSession"), "not-google-app"],
    [open("https://accounts.google.com/Logout"), "not-google-app"],
    [
      open("https://www.google.com/url?q=https://example.com/"),
      "not-google-app",
    ],
    [
      open(
        "https://drive.usercontent.google.com/download?id=x&export=download"
      ),
      "not-app-path",
    ],
    [open("file:///etc/passwd"), "not-google-app"],
    // oxlint-disable-next-line no-script-url -- the hostile input refused
    [open("javascript:alert(1)"), "not-google-app"],
    [open("meru://open?url=x"), "not-google-app"],
    // Web links Meru does not show.
    ["https://example.com/", "not-google-app"],
    ["https://accounts.google.com/AddSession", "not-google-app"],
    ["http://example.com/calendar.google.com", "not-google-app"],
    // Text no link holds.
    [`meru://ana@example.com/message/${ID}\n`, "malformed"],
    [`meru://ana@example.com/message/${ID}\u0085`, "malformed"],
    [`meru://ana@example.com/message/\uD800${ID}`, "malformed"],
    [open(`${CALENDAR}?q=${"a".repeat(9000)}`), "malformed"],
  ])("refuses %s, saying why", (url, reason) => {
    expect(read(url)).toStrictEqual({ kind: "refused", reason });
  });

  it("opens Gmail only on the origin the registry it is given claims, as the suite's stand-in", () => {
    const apps = standInApps({ gmail: "http://127.0.0.1:4000/" });

    expect(
      readIncomingLink(open("http://127.0.0.1:4000/mail/u/0/#sent"), apps)
    ).toStrictEqual({
      kind: "open",
      url: "http://127.0.0.1:4000/mail/u/0/#sent",
      web: false,
    });
    expect(readIncomingLink(open(INBOX), apps)).toStrictEqual({
      kind: "refused",
      reason: "not-google-app",
    });
  });

  it("admits on a stand-in's origin the pages its app lists on any of its own", () => {
    const apps = standInApps({ sheets: "http://127.0.0.1:4001/" });

    expect(
      readIncomingLink(
        "http://127.0.0.1:4001/spreadsheets/d/budget2026/edit",
        apps
      )
    ).toStrictEqual({
      kind: "open",
      url: "http://127.0.0.1:4001/spreadsheets/d/budget2026/edit",
      web: true,
    });
    expect(
      readIncomingLink(
        "http://127.0.0.1:4001/spreadsheets/d/budget2026/export",
        apps
      )
    ).toStrictEqual({ kind: "refused", reason: "not-app-path" });
  });
});

describe("the pages each app lets a link from outside open", () => {
  const DOC = "1aBcD3fGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE";
  const FOLDER = "0B2WS17qmp9--TGJZdVBjUGEyeFk";
  const KEY = "0-shared";
  // An event's id and its calendar's, encoded as Calendar writes them.
  const EID = "NmJpM2xzcDVhYjZoMmlxMjNmOGY2ZDdzZnIgYW5hQGV4YW1wbGUuY29t";
  const C = "https://calendar.google.com";
  const D = "https://drive.google.com";
  const G = "https://docs.google.com";
  const M = "https://meet.google.com";
  const script = "https://script.google.com";
  const classroom = "https://classroom.google.com";
  const contacts = "https://contacts.google.com";
  const forms = "https://forms.google.com";
  const groups = "https://groups.google.com";
  const keep = "https://keep.google.com";
  const photos = "https://photos.google.com";
  const sites = "https://sites.google.com";
  const tasks = "https://tasks.google.com";
  const vids = "https://vids.google.com";
  const CLASS = "NzIwNDM1MTk4MjYz";
  const admin = "https://admin.google.com";
  const ads = "https://ads.google.com";
  const analytics = "https://analytics.google.com";
  const gemini = "https://gemini.google.com";
  const notebook = "https://notebook.google.com";
  const notebooklm = "https://notebooklm.google.com";
  const search = "https://search.google.com";
  const chat = "https://chat.google.com";
  const voice = "https://voice.google.com";
  // A conversation's id, 11 characters as Chat writes it.
  const ROOM = "AAAA-b_1cDe";
  const NOTEBOOK = "0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b";

  it.each([
    // Calendar: its home, its views with dates, an event shared or edited.
    [`${C}/`, `${C}/`],
    [`${C}/calendar/`, `${C}/calendar/`],
    [`${C}/calendar/u/1`, `${C}/calendar/u/1`],
    [`${C}/calendar/u/0/r`, `${C}/calendar/u/0/r`],
    [`${C}/calendar/r/week`, `${C}/calendar/r/week`],
    [
      `${C}/calendar/u/2/r/month/2026/11/29`,
      `${C}/calendar/u/2/r/month/2026/11/29`,
    ],
    [
      `${C}/calendar/u/0/r?continue=https://example.com/`,
      `${C}/calendar/u/0/r`,
    ],
    [`${C}/calendar/event?eid=${EID}`, `${C}/calendar/event?eid=${EID}`],
    [
      // An invitation's link: its command, token and zone are dropped.
      `${C}/calendar/event?action=RESPOND&eid=${EID}&rst=1&tok=abc&ctz=Europe/Berlin&hl=en`,
      `${C}/calendar/event?eid=${EID}`,
    ],
    [
      `${C}/calendar/u/0/r/eventedit/${EID}`,
      `${C}/calendar/u/0/r/eventedit/${EID}`,
    ],
    // Drive: its views, a folder and a file, keeping a shared link's key.
    [`${D}/`, `${D}/`],
    [`${D}/drive/`, `${D}/drive/`],
    [`${D}/drive/u/1/my-drive`, `${D}/drive/u/1/my-drive`],
    [`${D}/drive/shared-with-me`, `${D}/drive/shared-with-me`],
    [
      `${D}/drive/folders/${FOLDER}?usp=sharing`,
      `${D}/drive/folders/${FOLDER}`,
    ],
    [
      `${D}/drive/u/0/folders/${FOLDER}?resourcekey=${KEY}`,
      `${D}/drive/u/0/folders/${FOLDER}?resourcekey=${KEY}`,
    ],
    [
      `${D}/file/d/${FOLDER}/view?usp=sharing&resourcekey=${KEY}`,
      `${D}/file/d/${FOLDER}/view?resourcekey=${KEY}`,
    ],
    [`${D}/file/d/${FOLDER}/preview`, `${D}/file/d/${FOLDER}/preview`],
    // Admin and Ads: their homes alone.
    [`${admin}/`, `${admin}/`],
    [`${ads}/?authuser=1`, `${ads}/`],
    // Analytics: its home and its app, a report's hash dropped.
    [`${analytics}/`, `${analytics}/`],
    [
      `${analytics}/analytics/web/#/p123456789/reports/intelligenthome`,
      `${analytics}/analytics/web/`,
    ],
    // Gemini: its home and a chat, a prompt dropped.
    [`${gemini}/`, `${gemini}/`],
    [`${gemini}/app?q=hello`, `${gemini}/app`],
    [`${gemini}/app/3f2a1b0c9d8e7f60`, `${gemini}/app/3f2a1b0c9d8e7f60`],
    // Gemini Notebook: its home and a notebook, on either of its hosts.
    [`${notebook}/`, `${notebook}/`],
    [
      `${notebook}/notebook/${NOTEBOOK}?authuser=0`,
      `${notebook}/notebook/${NOTEBOOK}`,
    ],
    [
      `${notebooklm}/notebook/${NOTEBOOK}`,
      `${notebooklm}/notebook/${NOTEBOOK}`,
    ],
    // Search Console: its home and a report, the property dropped.
    [`${search}/search-console`, `${search}/search-console`],
    [
      `${search}/search-console/performance?resource_id=sc-domain%3Aexample.com`,
      `${search}/search-console/performance`,
    ],
    // Chat: its home, a conversation and the account index's home, as seen.
    [`${chat}/`, `${chat}/`],
    [`${chat}/app/home`, `${chat}/app/home`],
    [`${chat}/app/chat/${ROOM}?cls=10`, `${chat}/app/chat/${ROOM}`],
    [`${chat}/u/1/app`, `${chat}/u/1/app`],
    [`${chat}/u/0/app/home#x`, `${chat}/u/0/app/home`],
    // Voice: its home and its three lists, never the number `a` would call.
    [`${voice}/`, `${voice}/`],
    [`${voice}/u/0/calls`, `${voice}/u/0/calls`],
    [`${voice}/u/0/calls?a=nc,+15550100`, `${voice}/u/0/calls`],
    [`${voice}/u/1/messages`, `${voice}/u/1/messages`],
    [`${voice}/u/0/voicemail#x`, `${voice}/u/0/voicemail`],
    // Apps Script: its home, its projects and one.
    [`${script}/`, `${script}/`],
    [`${script}/home`, `${script}/home`],
    [`${script}/d/${DOC}/edit?usp=drive_link`, `${script}/d/${DOC}/edit`],
    // Classroom: its classes, a class and its work, without a join code.
    [`${classroom}/`, `${classroom}/`],
    [`${classroom}/h`, `${classroom}/h`],
    [`${classroom}/u/1/h`, `${classroom}/u/1/h`],
    [`${classroom}/c/${CLASS}?cjc=abc123x`, `${classroom}/c/${CLASS}`],
    [`${classroom}/u/0/c/${CLASS}`, `${classroom}/u/0/c/${CLASS}`],
    [
      `${classroom}/u/2/c/${CLASS}/a/${CLASS}/details`,
      `${classroom}/u/2/c/${CLASS}/a/${CLASS}/details`,
    ],
    // Contacts: its home and a person.
    [`${contacts}/`, `${contacts}/`],
    [`${contacts}/person/c1234567890`, `${contacts}/person/c1234567890`],
    // Forms: its home and a form, prefilled answers dropped.
    [`${forms}/`, `${forms}/`],
    [
      `${G}/forms/d/e/${DOC}/viewform?usp=pp_url&entry.1=x`,
      `${G}/forms/d/e/${DOC}/viewform`,
    ],
    [`${G}/forms/d/${DOC}/edit`, `${G}/forms/d/${DOC}/edit`],
    [`${G}/forms/u/1/`, `${G}/forms/u/1/`],
    // Groups: a group and a conversation, a Workspace one under its domain.
    [`${groups}/`, `${groups}/`],
    [`${groups}/g/team-news`, `${groups}/g/team-news`],
    [`${groups}/g/team-news/c/AbC_12-x`, `${groups}/g/team-news/c/AbC_12-x`],
    [
      `${groups}/a/example.com/g/team/c/AbC_12-x`,
      `${groups}/a/example.com/g/team/c/AbC_12-x`,
    ],
    // Keep: its home at a note or a list.
    [`${keep}/#NOTE/1aBc-2dEf`, `${keep}/#NOTE/1aBc-2dEf`],
    [`${keep}/u/1/#LIST/1aBc-2dEf`, `${keep}/u/1/#LIST/1aBc-2dEf`],
    [`${keep}/#search/text=x`, `${keep}/`],
    // Photos: a photo, an album, and a shared album with its key.
    [`${photos}/`, `${photos}/`],
    [`${photos}/photo/AF1QipN_x-1`, `${photos}/photo/AF1QipN_x-1`],
    [`${photos}/album/AF1QipN_x-1`, `${photos}/album/AF1QipN_x-1`],
    [
      `${photos}/share/AF1QipN_x-1?key=YmFzZTY0_a-b&pli=1`,
      `${photos}/share/AF1QipN_x-1?key=YmFzZTY0_a-b`,
    ],
    // Sites: its home.
    [`${sites}/`, `${sites}/`],
    [`${sites}/u/1/`, `${sites}/u/1/`],
    // Tasks: its home and its page.
    [`${tasks}/`, `${tasks}/`],
    [`${tasks}/tasks/`, `${tasks}/tasks/`],
    // Vids: its home and a video.
    [`${vids}/`, `${vids}/`],
    [`${G}/videos/u/0/`, `${G}/videos/u/0/`],
    [`${G}/videos/d/${DOC}/edit?usp=sharing`, `${G}/videos/d/${DOC}/edit`],
    // Docs, at a tab and a heading.
    [`${G}/`, `${G}/`],
    [`${G}/document/u/0/`, `${G}/document/u/0/`],
    [`${G}/document/d/${DOC}/edit?usp=sharing`, `${G}/document/d/${DOC}/edit`],
    [
      `${G}/document/d/${DOC}/edit?tab=t.0#heading=h.gjdgxs`,
      `${G}/document/d/${DOC}/edit?tab=t.0#heading=h.gjdgxs`,
    ],
    [`${G}/document/u/1/d/${DOC}/view`, `${G}/document/u/1/d/${DOC}/view`],
    [
      `${G}/document/d/${DOC}/preview#bookmark=x`,
      `${G}/document/d/${DOC}/preview`,
    ],
    // Sheets, at a sheet and a range; Slides, at a slide.
    ["https://sheets.google.com/", "https://sheets.google.com/"],
    [
      `${G}/spreadsheets/d/${DOC}/edit?gid=0#gid=0&range=A1:C10`,
      `${G}/spreadsheets/d/${DOC}/edit?gid=0#gid=0&range=A1:C10`,
    ],
    [`${G}/spreadsheets/u/0/`, `${G}/spreadsheets/u/0/`],
    ["https://slides.google.com/", "https://slides.google.com/"],
    [
      `${G}/presentation/d/${DOC}/edit#slide=id.g1234abc_0_5`,
      `${G}/presentation/d/${DOC}/edit#slide=id.g1234abc_0_5`,
    ],
    // Meet: its home, a meeting by its code.
    [`${M}/`, `${M}/`],
    [`${M}/abc-defg-hij?authuser=1&hs=122`, `${M}/abc-defg-hij`],
    // The parser's own forms of the same page: a host in capitals, the
    // default port and dot segments resolved.
    [
      `https://DOCS.Google.COM:443/document/d/${DOC}/edit`,
      `${G}/document/d/${DOC}/edit`,
    ],
    [`${G}/document/d/${DOC}/export/../edit`, `${G}/document/d/${DOC}/edit`],
  ])("opens %s as %s", (url, opened) => {
    expect(read(url)).toStrictEqual({ kind: "open", url: opened, web: true });
    expect(read(open(url))).toStrictEqual({
      kind: "open",
      url: opened,
      web: false,
    });
  });

  it.each([
    // What signs out, or redirects.
    `${C}/calendar/logout`,
    `${D}/drive/logout`,
    `${G}/document/d/${DOC}/edit/../../../../logout`,
    `${M}/linkredirect?dest=https://example.com/`,
    `${G}/url?q=https://example.com/`,
    `${D}/open?id=${FOLDER}`,
    // What downloads, exports, publishes, copies, creates or submits.
    `${D}/uc?export=download&id=${FOLDER}`,
    `${D}/file/d/${FOLDER}/download`,
    `${G}/document/d/${DOC}/export?format=pdf`,
    `${G}/spreadsheets/d/${DOC}/export?format=csv`,
    `${G}/document/d/${DOC}/copy`,
    `${G}/document/d/${DOC}/pub`,
    `${G}/document/create`,
    `${G}/document/u/0/create?usp=docs_home`,
    `${G}/forms/d/e/${DOC}/formResponse?entry.1=x`,
    `${M}/new`,
    // Apps Script's web app runs as the account; Sites' new site.
    `${script}/macros/s/x/exec`,
    `${script}/u/0/home`,
    `${sites}/new`,
    `${sites}/view/someone/home`,
    `${sites}/s/${DOC}/edit`,
    // What joins a class or a group, edits contacts, or is not the page.
    `${classroom}/c/${CLASS}/edit`,
    `${groups}/g/team-news/join`,
    `${groups}/forum/#!forum/team-news`,
    `${contacts}/new`,
    `${contacts}/trash`,
    `${photos}/lr/photo/AF1QipN_x-1`,
    `${tasks}/embed/list/x`,
    `${keep}/note/1aBc`,
    `${forms}/forms/d/e/${DOC}/viewform`,
    `${G}/videos/d/${DOC}/export`,
    `${G}/videos/d/${DOC}/copy`,
    // Every page of My Account, which changes the account; Admin's and
    // Ads' pages; a report and a shared Gemini chat until seen; Search
    // Console under an account; a notebook id not of its shape.
    "https://myaccount.google.com/",
    "https://myaccount.google.com/security",
    "https://myaccount.google.com/signinoptions/password",
    `${admin}/ac/users`,
    `${ads}/aw/overview?ocid=1`,
    `${ads}/um/signin`,
    `${analytics}/analytics/web/provision`,
    `${gemini}/share/3f2a1b0c9d8e`,
    `${gemini}/app/not-hex`,
    `${search}/u/1/search-console`,
    `${search}/search-console/Performance`,
    `${notebook}/notebook/x`,
    `${notebooklm}/notebook/${NOTEBOOK}/extra`,
    // Chat's attachments, and the shapes not seen in Chat: a room or a DM
    // by the old paths, its home's own link, a conversation under an
    // account, an id of another length.
    `${chat}/u/0/api/get_attachment_url`,
    `${chat}/api/${ROOM}?url_type=DOWNLOAD_URL&attachment_token=x`,
    `${chat}/room/${ROOM}`,
    `${chat}/dm/${ROOM}`,
    `${chat}/home`,
    `${chat}/u/0/app/chat/${ROOM}`,
    `${chat}/app/chat/${ROOM}x`,
    `${chat}/app/chat/short`,
    "https://chat.usercontent.google.com/",
    // Voice's lists without an account, and anything else of it.
    `${voice}/calls`,
    `${voice}/u/0/`,
    `${voice}/u/0/settings`,
    `${voice}/u/x/calls`,
    "https://voice.usercontent.google.com/",
    // A nickname, which can create a meeting no one has opened yet.
    `${M}/lookup/team-standup`,
    `${C}/calendar/render?action=TEMPLATE&text=Lunch`,
    `${C}/calendar/r/eventedit`,
    `${C}/calendar/r/eventedit/copy/${EID}`,
    // An event link naming no event, or one not of an event's shape.
    `${C}/calendar/event`,
    `${C}/calendar/event?eid=a%2F..%2Fb`,
    `${C}/calendar/event?eid=${EID}&eid=${EID}`,
    // A path that only begins as an admitted one, or goes on past it.
    `${C}/calendar/r/weekly`,
    `${D}/drive/my-drive-extra`,
    `${G}/document/d/${DOC}/edit/extra`,
    `${G}/document/d/${DOC}/editx`,
    `${G}/document/d/${DOC}`,
    `${M}/abc-defg-hij/extra`,
    // An id too short, or holding an encoded slash or dots.
    `${G}/document/d/short/edit`,
    `${G}/document/d/${DOC}%2F..%2Fexport/edit`,
    `${D}/file/d/%2E%2E/view`,
    // Another case than Google writes.
    `${G}/Document/d/${DOC}/edit`,
    `${G}/document/d/${DOC}/EDIT`,
    `${M}/ABC-DEFG-HIJ`,
    // An account path other than `/u/<n>/`, and Workspace's old one.
    `${G}/document/u/x/d/${DOC}/edit`,
    `${G}/a/example.com/document/d/${DOC}/edit`,
    // A page left out, and the usercontent origins, which serve files.
    `${G}/spreadsheets/d/${DOC}/htmlview`,
    `https://docs.usercontent.google.com/document/d/${DOC}/edit`,
    `https://drive.usercontent.google.com/download?id=${FOLDER}`,
  ])("refuses %s", (url) => {
    expect(read(url)).toStrictEqual({
      kind: "refused",
      reason: "not-app-path",
    });
  });

  it.each([
    // Hosts no app claims: Google's sign-in and redirector, a
    // look-alike, a trailing dot, another port, credentials, and apps Meru
    // does not show.
    "https://accounts.google.com/Logout",
    "https://www.google.com/url?q=https://example.com/",
    "https://www.google.com/calendar/event?eid=x",
    "https://calendar.google.com.evil.example/calendar/r",
    "https://docs.google.com./document/u/0/",
    "https://meet.google.com:8443/abc-defg-hij",
    "https://ana@meet.google.com/abc-defg-hij",
    "https://forms.gle/abc",
    // Search Console's host outside its path.
    "https://search.google.com/",
    "https://search.google.com/test/rich-results",
  ])("refuses %s, which no app claims", (url) => {
    expect(read(url)).toStrictEqual({
      kind: "refused",
      reason: "not-google-app",
    });
  });
});

describe(messageIdOf, () => {
  const gmail = "https://mail.google.com/mail/u/0/";

  it.each([
    [`#inbox/${ID}`, ID],
    [`#all/${HEX}`, HEX],
    [`#sent/${ID}?compose=new`, ID],
    [`#search/from%3Aana/${ID}`, ID],
    [`#label/Work%2FProjects/${ID}`, ID],
    [`#category/social/${ID}`, ID],
  ])("reads the message of %s", (hash, id) => {
    expect(messageIdOf(`${gmail}${hash}`)).toBe(id);
  });

  it.each([
    "",
    "#inbox",
    "#search/somelongsearchterm",
    "#label/SomeLongLabelName123",
    `#inbox/${ID}/extra`,
    "#settings/general",
    "#compose",
  ])("finds none in %j", (hash) => {
    expect(messageIdOf(`${gmail}${hash}`)).toBeUndefined();
  });
});

describe(messageLink, () => {
  it("writes v3's form, which reads back as the same message", () => {
    const link = messageLink("Ana@Example.com", ID);

    expect(link).toBe(`meru://ana@example.com/message/${ID}`);
    expect(read(link)).toStrictEqual({
      kind: "message",
      address: "ana@example.com",
      messageId: ID,
    });
    expect(messageHash(ID)).toBe(`#inbox/${ID}`);
  });
});
