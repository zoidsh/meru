import { isViewHash } from "./gmail-view.ts";
import { isWebUrl } from "./google-redirect.ts";

/**
 * A workspace app: what a tab of it is called, where it starts, the URLs it
 * claims and whether a profile may have more than one tab of it. Its icon is
 * drawn by the shell from its id. Adding an app is an entry here and an icon.
 */
export interface App {
  id: AppId;
  /** Google's product name, which is not translated. */
  name: string;
  home: string;
  claims: readonly Claim[];
  singleInstance: boolean;
  /**
   * Whether a tab of it reopens where it was, when the app still claims that
   * URL, rather than at its home.
   */
  restoresUrl: boolean;
  /**
   * Permissions its pages get beyond what every app's do, by Electron's
   * names; see `allowsPermission`.
   */
  permissions: readonly string[];
  /**
   * Whether Meru mutes its page, whose only sound is the chime it plays with
   * each notification: Meru's own sound plays instead, under the person's
   * choice, volume, Do Not Disturb and quiet hours, which the page's ignores.
   */
  pageMuted: boolean;
  /**
   * Whether its views have Electron's old paste, `document.execCommand("paste")`,
   * which Docs' Edit menu uses. It is on for the whole view: Electron lets any
   * frame in it paste after a click in that frame without asking Meru, whose
   * check of `deprecated-sync-clipboard-read` decides only a paste with no
   * click. Tim accepted that on 18 December 2026 as v3 had it, for the five
   * editors alone. Electron 47 removes the old paste, after which Edit >
   * Paste shows Docs' own message about the keyboard shortcut instead.
   */
  deprecatedPaste: boolean;
  /**
   * Whether New tab, the Google app buttons and the Always open in your
   * default browser dialog offer it; an unlisted app opens only from a link.
   */
  listed: boolean;
}

/**
 * An origin, and optionally the first path segments under it that the claim
 * is limited to. A claim limited to paths wins over one that is not, which is
 * how Sheets and Slides take their part of `docs.google.com` from Docs.
 */
export interface Claim {
  origin: string;
  /**
   * Whether the origin serves files people upload, which never read the
   * clipboard whatever their app may.
   */
  userContent?: boolean;
  paths?: readonly string[];
  /**
   * The pages of this origin a link from outside Meru may open; any other
   * is refused, since an app's origin also carries its sign-out, its
   * redirectors and its downloads.
   */
  links?: readonly LinkPath[];
}

/**
 * A page a link from outside may open, matched on the parsed URL's whole
 * path. The URL opened is rebuilt from what the entry admits alone: any
 * parameter it does not keep is dropped, as is a hash it does not keep.
 */
export interface LinkPath {
  path: RegExp;
  /**
   * The parameters kept, each by its value's shape, when it is given once;
   * every other is dropped, so a command or a redirect riding on a page
   * never reaches it.
   */
  query?: Readonly<Record<string, RegExp>>;
  /** Of `query`, those without which the link is refused. */
  required?: readonly string[];
  /** Whether the hash is kept. */
  hash?: (hash: string) => boolean;
  /** The path opened in place of the one matched. */
  opens?: string;
}

/** v3's ids, in `APPS` order: Gmail, then the rest A to Z by name. */
export const APP_IDS = [
  "gmail",
  "admin",
  "ads",
  "analytics",
  "appsScript",
  "calendar",
  "chat",
  "classroom",
  "contacts",
  "docs",
  "drive",
  "forms",
  "gemini",
  "notebook",
  "groups",
  "keep",
  "meet",
  "myaccount",
  "photos",
  "searchConsole",
  "sheets",
  "sites",
  "slides",
  "tasks",
  "vids",
  "voice",
] as const;

/** The apps whose `listed` is false. */
export type UnlistedAppId = "myaccount";

export type AppId = (typeof APP_IDS)[number];

/**
 * v3 claims each app's own subdomain of google.com and its usercontent one.
 * Links from outside may open pages of the first alone: the usercontent
 * origin serves files.
 */
const googleSubdomain = (
  subdomain: string,
  { paths, links }: Pick<Claim, "paths" | "links"> = {}
): Claim[] => [
  {
    origin: `https://${subdomain}.google.com`,
    ...(paths && { paths }),
    ...(links && { links }),
  },
  {
    origin: `https://${subdomain}.usercontent.google.com`,
    userContent: true,
    ...(paths && { paths }),
  },
];

/** A pattern over a URL's whole path. */
const wholePath = (pattern: string) => new RegExp(`^${pattern}$`, "u");

/** Whether a hash is, whole, of the pattern. */
const hashOf = (pattern: string) => {
  const shape = wholePath(pattern);

  return (hash: string) => shape.test(hash);
};

// The signed-in account a page is for, where an app's paths name one.
const ACCOUNT = String.raw`(?:u/\d+/)?`;
const FILE_ID = String.raw`[\w-]{10,200}`;
// An id whose length is not known.
const ID = String.raw`[\w-]{1,200}`;
const ROOT: LinkPath = { path: wholePath("/") };

// Drive asks for a file's or folder's key, from a link shared since
// September 2021, of anyone who has not opened it before.
const RESOURCE_KEY = { resourcekey: /^[\w-]{1,100}$/u };

/**
 * What a link from outside may open of each app: its home and the pages
 * people share of it, each of which shows something and changes nothing.
 * Never a page that signs out, adds or switches an account, redirects to a
 * URL it carries, downloads, exports, copies, creates, deletes or sends:
 * so `?action=RESPOND` on an event, Docs' `/copy` (which offers to put a
 * copy of a stranger's file into the account), `/export`, Drive's `/uc` and
 * Meet's `/new` and `/linkredirect` are left out.
 */
const CALENDAR_LINKS: readonly LinkPath[] = [
  ROOT,
  { path: wholePath(String.raw`/calendar/(?:u/\d+/?)?`) },
  {
    path: wholePath(
      String.raw`/calendar/${ACCOUNT}r(?:/(?:day|week|month|agenda)(?:/\d{4}/\d{1,2}/\d{1,2})?)?/?`
    ),
  },
  {
    path: wholePath(String.raw`/calendar/${ACCOUNT}r/eventedit/[\w-]{1,1024}`),
  },
  {
    path: wholePath(String.raw`/calendar/${ACCOUNT}event`),
    query: { eid: /^[\w-]{1,1024}$/u },
    required: ["eid"],
  },
];

const DRIVE_LINKS: readonly LinkPath[] = [
  ROOT,
  { path: wholePath(String.raw`/drive/(?:u/\d+/?)?`) },
  {
    path: wholePath(
      String.raw`/drive/${ACCOUNT}(?:my-drive|shared-with-me|recent|starred|shared-drives)`
    ),
  },
  {
    path: wholePath(String.raw`/drive/${ACCOUNT}folders/${FILE_ID}`),
    query: RESOURCE_KEY,
  },
  {
    path: wholePath(String.raw`/file/d/${FILE_ID}/(?:view|preview)`),
    query: RESOURCE_KEY,
  },
];

/** An editor's home and a file of it, as the editors on `docs.google.com` share them. */
const editorLinks = (
  kind: string,
  file: Pick<LinkPath, "query" | "hash">
): LinkPath[] => [
  { path: wholePath(String.raw`/${kind}/(?:u/\d+/?)?`) },
  {
    path: wholePath(
      String.raw`/${kind}/${ACCOUNT}d/${FILE_ID}/(?:edit|view|preview)`
    ),
    ...file,
  },
];

// Not `/formResponse`, which submits.
const FORMS_LINKS: readonly LinkPath[] = [
  { path: wholePath(String.raw`/forms/(?:u/\d+/?)?`) },
  {
    path: wholePath(
      String.raw`/forms/${ACCOUNT}d/${FILE_ID}/(?:edit|viewform)`
    ),
  },
  { path: wholePath(String.raw`/forms/${ACCOUNT}d/e/${FILE_ID}/viewform`) },
];

// Not `/macros/…`, which runs a web app as the account.
const APPS_SCRIPT_LINKS: readonly LinkPath[] = [
  ROOT,
  { path: wholePath("/home") },
  { path: wholePath(String.raw`/d/${FILE_ID}/edit`) },
];

// Only the shapes seen in Chat itself, a conversation's id 11 characters;
// not `/api/…`, which serves its attachments.
const CHAT_LINKS: readonly LinkPath[] = [
  ROOT,
  { path: wholePath("/app/home") },
  { path: wholePath(String.raw`/app/chat/[\w-]{11}`) },
  { path: wholePath(String.raw`/u/\d+/app(?:/home)?`) },
];

// Not a class's join code, `cjc`, which joins the class.
const CLASSROOM_LINKS: readonly LinkPath[] = [
  ROOT,
  { path: wholePath(String.raw`/${ACCOUNT}h`) },
  { path: wholePath(String.raw`/${ACCOUNT}c/${ID}`) },
  { path: wholePath(String.raw`/${ACCOUNT}c/${ID}/a/${ID}/details`) },
];

const CONTACTS_LINKS: readonly LinkPath[] = [
  ROOT,
  { path: wholePath(String.raw`/person/${ID}`) },
];

// A Workspace group is under its domain; not `/join`, which joins it.
const GROUPS_LINKS: readonly LinkPath[] = [
  ROOT,
  {
    path: wholePath(
      String.raw`/(?:a/[\w-]{1,63}(?:\.[\w-]{1,63}){1,10}/)?g/${ID}(?:/c/${ID})?`
    ),
  },
];

const KEEP_LINKS: readonly LinkPath[] = [
  {
    path: wholePath(String.raw`/${ACCOUNT}`),
    hash: hashOf(String.raw`#(?:NOTE|LIST)/${ID}`),
  },
];

const PHOTOS_LINKS: readonly LinkPath[] = [
  ROOT,
  { path: wholePath(String.raw`/(?:photo|album)/${ID}`) },
  {
    path: wholePath(String.raw`/share/${ID}`),
    query: { key: /^[\w-]{1,200}$/u },
  },
];

// Not `/new`, which may make a site, nor a published site, `/view/…` or
// `/s/…`, which is anyone's page.
const SITES_LINKS: readonly LinkPath[] = [
  { path: wholePath(String.raw`/${ACCOUNT}`) },
];

const TASKS_LINKS: readonly LinkPath[] = [ROOT, { path: wholePath("/tasks/") }];

const ROOT_ONLY: readonly LinkPath[] = [ROOT];

// Not `a`, which places a call to the number it carries.
const VOICE_LINKS: readonly LinkPath[] = [
  ROOT,
  { path: wholePath(String.raw`/u/\d+/(?:calls|messages|voicemail)`) },
];

// Not a report's hash, `#/p<id>/…`, until its shape is known.
const ANALYTICS_LINKS: readonly LinkPath[] = [
  ROOT,
  { path: wholePath("/analytics/web/") },
];

// Not `/share/<id>`, anyone's conversation, until it is seen; `q`, which
// asks Gemini, is dropped.
const GEMINI_LINKS: readonly LinkPath[] = [
  ROOT,
  { path: wholePath("/app") },
  { path: wholePath(String.raw`/app/[\da-f]{1,64}`) },
];

const NOTEBOOK_LINKS: readonly LinkPath[] = [
  ROOT,
  {
    path: wholePath(
      String.raw`/notebook/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}`
    ),
  },
];

// Not under `/u/<n>/` until seen; `resource_id`, the property, is dropped
// until its shape is known.
const SEARCH_CONSOLE_LINKS: readonly LinkPath[] = [
  { path: wholePath("/search-console") },
  { path: wholePath("/search-console/[a-z-]{1,100}") },
];

// Not `/lookup/<nickname>`: in Workspace for Education, opening a nickname
// no meeting has yet can create one.
const MEET_LINKS: readonly LinkPath[] = [
  ROOT,
  { path: wholePath("/[a-z]{3}-[a-z]{4}-[a-z]{3}") },
];

const entry = (id: AppId, name: string, claims: readonly Claim[]): App => ({
  id,
  name,
  home: claims[0]?.origin ?? "",
  claims,
  singleInstance: false,
  restoresUrl: true,
  permissions: [],
  pageMuted: false,
  deprecatedPaste: false,
  listed: true,
});

/**
 * An editor on `docs.google.com`, whose Edit menu reads the clipboard
 * unasked, as v3 let it.
 */
const editor = (app: App): App => ({
  ...app,
  permissions: [
    ...app.permissions,
    "clipboard-read",
    "deprecated-sync-clipboard-read",
  ],
  deprecatedPaste: true,
});

/**
 * The apps a run may open tabs of: every one with `workspaceApps`, else
 * Gmail alone.
 */
export const entitledApps = (
  apps: readonly App[],
  workspaceApps: boolean
): readonly App[] =>
  workspaceApps ? apps : apps.filter((app) => app.id === "gmail");

/** Tabs & Google Apps' two settings, as the run reads them. */
export interface AppOpening {
  openAppsInMeru: boolean;
  appsInDefaultBrowser: readonly string[];
}

/**
 * Whether a new tab of the app, from a link or New tab, opens in Meru rather
 * than the default browser. Gmail always does, as in v3.
 */
export const opensInMeru = (
  app: Pick<App, "id">,
  { openAppsInMeru, appsInDefaultBrowser }: AppOpening
) =>
  app.id === "gmail" ||
  (openAppsInMeru && !appsInDefaultBrowser.includes(app.id));

/**
 * Gmail, then the rest A to Z by name, the order every list of apps shows.
 * Docs, Forms, Sheets, Slides and Vids share `docs.google.com`, told apart
 * by path.
 */
export const APPS: readonly App[] = [
  {
    ...entry(
      "gmail",
      "Gmail",
      googleSubdomain("mail", {
        // Its app, with a view's or a message's hash; not `/mail/logout`.
        // The bare origin, which people type and paste, opens the app as
        // `/mail/` does, with nothing of its own kept.
        links: [
          { path: wholePath(String.raw`/mail/(?:u/\d+/)?`), hash: isViewHash },
          { path: wholePath("/"), opens: "/mail/" },
        ],
      })
    ),
    home: "https://mail.google.com/mail/u/0",
    singleInstance: true,
    // As v3: Gmail always opens at the inbox.
    restoresUrl: false,
    // Its own web notifications would double the ones main makes from the feed.
    permissions: [],
  },
  entry("admin", "Admin", googleSubdomain("admin", { links: ROOT_ONLY })),
  entry("ads", "Ads", googleSubdomain("ads", { links: ROOT_ONLY })),
  entry(
    "analytics",
    "Analytics",
    googleSubdomain("analytics", { links: ANALYTICS_LINKS })
  ),
  entry(
    "appsScript",
    "Apps Script",
    googleSubdomain("script", { links: APPS_SCRIPT_LINKS })
  ),
  {
    ...entry(
      "calendar",
      "Calendar",
      googleSubdomain("calendar", { links: CALENDAR_LINKS })
    ),
    permissions: ["notifications"],
    pageMuted: true,
  },
  {
    ...entry("chat", "Chat", googleSubdomain("chat", { links: CHAT_LINKS })),
    // Its page is never muted, since its huddles play in it.
    permissions: ["notifications"],
  },
  entry(
    "classroom",
    "Classroom",
    googleSubdomain("classroom", { links: CLASSROOM_LINKS })
  ),
  entry(
    "contacts",
    "Contacts",
    googleSubdomain("contacts", { links: CONTACTS_LINKS })
  ),
  editor(
    entry("docs", "Docs", [
      ...googleSubdomain("docs", { links: [ROOT] }),
      ...googleSubdomain("docs", {
        paths: ["document"],
        links: editorLinks("document", {
          query: { tab: /^t\.[\w-]{1,100}$/u },
          hash: hashOf(String.raw`#heading=h\.[\w-]{1,100}`),
        }),
      }),
    ])
  ),
  entry("drive", "Drive", googleSubdomain("drive", { links: DRIVE_LINKS })),
  editor(
    entry("forms", "Forms", [
      ...googleSubdomain("forms", { links: [ROOT] }),
      ...googleSubdomain("docs", { paths: ["forms"], links: FORMS_LINKS }),
    ])
  ),
  entry("gemini", "Gemini", googleSubdomain("gemini", { links: GEMINI_LINKS })),
  // Its legacy host, which redirects to the current one, is claimed too, so
  // a link written before the move still opens the app.
  entry("notebook", "Gemini Notebook", [
    ...googleSubdomain("notebook", { links: NOTEBOOK_LINKS }),
    ...googleSubdomain("notebooklm", { links: NOTEBOOK_LINKS }),
  ]),
  entry("groups", "Groups", googleSubdomain("groups", { links: GROUPS_LINKS })),
  entry("keep", "Keep", googleSubdomain("keep", { links: KEEP_LINKS })),
  {
    ...entry("meet", "Meet", googleSubdomain("meet", { links: MEET_LINKS })),
    // Unprompted, as v3: macOS asks for the camera and microphone itself.
    permissions: ["notifications", "media", "speaker-selection"],
  },
  {
    // Opened from links alone, as v3: a page from Gmail's account menu, in
    // the profile's own session rather than the default browser's. No link
    // from outside opens it, since its pages change the account.
    ...entry("myaccount", "My Account", googleSubdomain("myaccount")),
    listed: false,
  },
  entry("photos", "Photos", googleSubdomain("photos", { links: PHOTOS_LINKS })),
  {
    // Only its part of the host, which serves Google Search's other tools.
    ...entry(
      "searchConsole",
      "Search Console",
      googleSubdomain("search", {
        paths: ["search-console"],
        links: SEARCH_CONSOLE_LINKS,
      })
    ),
    home: "https://search.google.com/search-console",
  },
  editor(
    entry("sheets", "Sheets", [
      ...googleSubdomain("sheets", { links: [ROOT] }),
      ...googleSubdomain("docs", {
        paths: ["spreadsheets"],
        links: editorLinks("spreadsheets", {
          query: { gid: /^\d{1,12}$/u },
          hash: hashOf(
            String.raw`#gid=\d{1,12}(?:&range=[A-Z]{1,3}\d{0,7}(?::[A-Z]{1,3}\d{0,7})?)?`
          ),
        }),
      }),
    ])
  ),
  entry("sites", "Sites", googleSubdomain("sites", { links: SITES_LINKS })),
  editor(
    entry("slides", "Slides", [
      ...googleSubdomain("slides", { links: [ROOT] }),
      ...googleSubdomain("docs", {
        paths: ["presentation"],
        links: editorLinks("presentation", {
          hash: hashOf(String.raw`#slide=id\.[\w-]{1,100}`),
        }),
      }),
    ])
  ),
  entry("tasks", "Tasks", googleSubdomain("tasks", { links: TASKS_LINKS })),
  editor(
    entry("vids", "Vids", [
      ...googleSubdomain("vids", { links: [ROOT] }),
      ...googleSubdomain("docs", {
        paths: ["videos"],
        links: editorLinks("videos", {}),
      }),
    ])
  ),
  {
    ...entry(
      "voice",
      "Voice",
      googleSubdomain("voice", { links: VOICE_LINKS })
    ),
    // Unprompted, as v3. Its page is never muted, since calls ring in it.
    permissions: ["notifications", "media", "speaker-selection"],
  },
];

export const isAppId = (value: string): value is AppId =>
  (APP_IDS as readonly string[]).includes(value);

/**
 * The registry the suite's build uses: each app given a stand-in URL starts
 * there and claims that origin alone, with every page a link may open on
 * any of its origins; the rest claim nothing.
 */
export const standInApps = (
  urls: Partial<Record<AppId, string>>
): readonly App[] =>
  APPS.map((registered) => {
    const url = urls[registered.id];
    const links = registered.claims.flatMap((claim) => claim.links ?? []);

    return url
      ? {
          ...registered,
          home: url,
          claims: [{ origin: new URL(url).origin, links }],
        }
      : { ...registered, claims: [] };
  });

/**
 * Whether a window `app`'s page opens at `url` gets the old paste: a page of
 * the same app, never one of its user content, which serves uploaded files.
 */
export const childPastesAt = (apps: readonly App[], app: App, url: string) => {
  const origin = URL.parse(url)?.origin;

  return (
    app.deprecatedPaste &&
    appForUrl(apps, url)?.id === app.id &&
    !app.claims.some((claim) => claim.userContent && claim.origin === origin)
  );
};

/** Where a restored tab loads first: its page, or `home`, its app's by default. */
export const restoreUrl = (
  apps: readonly App[],
  app: App,
  url: string,
  home = app.home
) => (app.restoresUrl && appForUrl(apps, url)?.id === app.id ? url : home);

/**
 * The first path segment, after the `/u/<n>` or `/a/<domain>` a signed-in
 * Google URL may start with.
 */
const firstSegment = (pathname: string) => {
  const segments = pathname.split("/").filter(Boolean);
  const [head, , third] = segments;

  return head === "u" || head === "a" ? third : head;
};

/**
 * The app that claims a URL, by its parsed origin, so a look-alike host or a
 * claimed host in the path or the credentials claims nothing.
 */
export const appForUrl = (
  apps: readonly App[],
  url: string
): App | undefined => {
  const parsed = URL.parse(url);

  if (!parsed || !isWebUrl(parsed)) {
    return;
  }

  const segment = firstSegment(parsed.pathname);
  let fallback: App | undefined;

  for (const candidate of apps) {
    for (const claim of candidate.claims) {
      if (claim.origin !== parsed.origin) {
        continue;
      }

      if (!claim.paths) {
        fallback ??= candidate;
      } else if (segment !== undefined && claim.paths.includes(segment)) {
        return candidate;
      }
    }
  }

  return fallback;
};

export const findApp = (apps: readonly App[], id: string) =>
  apps.find((candidate) => candidate.id === id);
