/*
 * The pages this machine serves to the views the app creates: one for a
 * workspace app to load, and the Gmail stand-in every account view loads.
 *
 * Those views normally load a Google property, and pointing a test at one would
 * put a live third-party site inside the assertion: a slow morning at Google
 * reads as a broken view, nothing served there is stable enough to click, and
 * which sign-in page a signed-out account view gets is Google's decision to
 * make from the user agent. Serving the pages here keeps what a view loads
 * under the test's control while leaving the view itself entirely real — it is
 * the same `WebContentsView`, in the same session, loaded through the same
 * `loadUrl`.
 *
 * Deliberately `node:http` rather than `Bun.serve`: Playwright runs the suite
 * in workers it starts under Node, where Bun's globals are not there to use.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** What the download route sends, and what the file on disk should end up holding. */
export const DOWNLOAD_BODY = "Downloaded by an end-to-end test.\n";

export const DOWNLOAD_FILE_NAME = "meru-e2e-download.txt";

/**
 * The path an account view is pointed at, shaped like Gmail's own URL so that
 * what the app appends to it — the `extsrc=mailto` query a compose window
 * carries — lands on this route too.
 */
const GMAIL_PATH = "/gmail/u/0";

/**
 * How a caller asks for a load that takes its time, as a path segment rather
 * than a query so that the app appending its own query to the URL leaves it
 * alone.
 */
const DELAY_PATH = "/delay/";

const SIGN_IN_PATH = "/signin";

/** What the page an account view ends up on is titled. */
export const SIGN_IN_PAGE_TITLE = "Sign In Stand-In";

/**
 * A page titled by whatever asked for it, so a view can be told from its
 * neighbours by title as well as by URL.
 *
 * A caller should title these differently from the workspace app's own label.
 * `WorkspaceApp.resolveTitle` falls back to that label when no page title ever
 * arrives, so a page titled "Calendar" leaves a Calendar tab reading "Calendar"
 * whether it loaded or not — and an assertion on the tab would hold either way.
 */
function renderPage(pageTitle: string) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${pageTitle}</title></head>
<body>
<h1>${pageTitle}</h1>
<a id="download" href="/download" download>Download the file</a>
</body>
</html>
`;
}

const CONTEXT_MENU_PATH = "/context-menu/";

/** A single gray pixel, drawn large enough to right-click. */
const CONTEXT_MENU_IMAGE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
  "base64",
);

/** The same pixel with enough after its end to take its data URL past Chromium's 2 MB limit. */
const LARGE_DATA_IMAGE_URL = `data:image/png;base64,${Buffer.concat([
  CONTEXT_MENU_IMAGE,
  Buffer.alloc(3 * 1024 * 1024),
]).toString("base64")}`;

/**
 * One of everything the context menu offers its own items for. Each address
 * carries `token`, so what lands on the clipboard can only have come from this
 * run.
 */
function renderContextMenuPage(token: string) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Context Menu Stand-In</title></head>
<body>
<p><a id="link" href="https://example.com/${token}/link">A link</a></p>
<p><a id="link-without-text" href="https://example.com/${token}/no-text" style="display: block; width: 64px; height: 24px; background: gray"></a></p>
<p><img id="image" src="${CONTEXT_MENU_PATH}${token}/image.png" alt="" width="64" height="64"></p>
<p><img id="held-image" src="${CONTEXT_MENU_PATH}${token}/held-image.png" alt="" width="64" height="64"></p>
<p><a id="email" href="mailto:${token}@example.com">An email address</a></p>
<p><input id="input" value="Meru"></p>
</body>
</html>
`;
}

function renderLargeDataImagePage() {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Large Data Image Stand-In</title></head>
<body>
<p><img id="image" src="${LARGE_DATA_IMAGE_URL}" alt="" width="64" height="64"></p>
</body>
</html>
`;
}

const GMAIL_LISTS_PATH = "/gmail-lists";

/** How long the stand-in takes to draw the inbox list after the hash lands on it. */
export const GMAIL_LISTS_INBOX_DRAW_DELAY = 300;

/*
 * Gmail's habit of keeping one list container per list it has drawn, each with
 * its own Refresh control, and showing only the current one: the inbox at
 * `#inbox`, Starred at `#starred`, and neither in a thread. The inbox is drawn
 * a little after the hash reaches it, as a list Gmail has to draw again is. A
 * press is recorded with whether its control was showing, which is what the
 * page reads back as `window.presses`.
 */
function renderGmailListsPage() {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Gmail Lists Stand-In</title>
<style>[act="20"] { width: 20px; height: 20px; background: gray; }</style></head>
<body>
<span><a href="#inbox">Inbox</a></span>
<div id="inbox-list" hidden><div act="20" data-list="inbox"></div></div>
<div id="starred-list" hidden><div act="20" data-list="starred"></div></div>
<script>
  window.presses = [];
  document.addEventListener("pointerdown", (event) => {
    const control = event.target.closest('[act="20"]');
    if (control) {
      window.presses.push({ list: control.dataset.list, shown: control.checkVisibility(), hash: location.hash });
    }
  });
  const inboxList = document.getElementById("inbox-list");
  const starredList = document.getElementById("starred-list");
  let drawInbox;
  const show = () => {
    clearTimeout(drawInbox);
    inboxList.hidden = true;
    starredList.hidden = location.hash !== "#starred";
    if (location.hash === "#inbox") {
      drawInbox = setTimeout(() => { inboxList.hidden = false; }, ${GMAIL_LISTS_INBOX_DRAW_DELAY});
    }
  };
  window.addEventListener("hashchange", show);
  show();
</script>
</body>
</html>
`;
}

const FILE_PATH = "/file";

const DROPPED_FILE_PART = Buffer.alloc(200_000, "a");

export type TestFile = {
  name: string;
  type: string;
  body?: string;
  /**
   * `heldBody` sends half the body and the rest on release, `heldBodyOfUnknownSize`
   * the same with no `content-length`, and `dropped` half the bytes it promised
   * before cutting the connection.
   */
  delivery?: "heldBody" | "heldBodyOfUnknownSize" | "dropped";
};

async function serveFile(
  response: ServerResponse,
  { name, type, body = "", delivery }: TestFile,
  whenReleased: () => Promise<void>,
) {
  const headers = {
    "content-type": type,
    "content-disposition": `attachment; filename="${name}"`,
    // Chromium otherwise holds a text response back until it has enough of it to sniff.
    "x-content-type-options": "nosniff",
  };

  const middle = Math.floor(body.length / 2);

  if (delivery === "dropped") {
    response.writeHead(200, {
      ...headers,
      "content-length": DROPPED_FILE_PART.length * 2,
    });

    response.write(DROPPED_FILE_PART);

    setTimeout(() => {
      response.destroy();
    }, 300);

    return;
  }

  if (delivery === "heldBody" || delivery === "heldBodyOfUnknownSize") {
    response.writeHead(
      200,
      delivery === "heldBody" ? { ...headers, "content-length": Buffer.byteLength(body) } : headers,
    );

    response.write(body.slice(0, middle));

    await whenReleased();

    response.end(body.slice(middle));

    return;
  }

  response.writeHead(200, { ...headers, "content-length": Buffer.byteLength(body) });

  response.end(body);
}

function respond(
  request: IncomingMessage,
  response: ServerResponse,
  whenReleased: () => Promise<void>,
) {
  /*
   * Resolved against the request's own authority rather than a fixed host, so
   * that the redirect below can name this same server on the port it ended up
   * listening on without the handler having to be told what that port is.
   */
  const requestUrl = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);

  if (requestUrl.pathname.startsWith(GMAIL_PATH)) {
    /*
     * Off this origin and onto another host, which is what signed-out Gmail
     * does: it redirects the view to accounts.google.com. Two things the suite
     * reads follow from the view ending up somewhere other than where it was
     * sent — the account's attention flag, which the app sets from the URL no
     * longer starting with the Gmail one, and a page that commits in a renderer
     * process of its own, since Chromium isolates `localhost` from `127.0.0.1`
     * as two sites. `localhost` is this very server under its other name, so
     * nothing else has to be listening.
     */
    const redirect = () => {
      response.writeHead(302, {
        location: `http://localhost:${requestUrl.port}${SIGN_IN_PATH}`,
      });

      response.end();
    };

    const delay = Number.parseInt(requestUrl.pathname.split(DELAY_PATH)[1] ?? "", 10);

    if (Number.isNaN(delay)) {
      redirect();

      return;
    }

    /*
     * Guarded against the app having quit and the server having been closed
     * while the timer was pending: an exception out of a timer is an uncaught
     * exception that takes the Playwright worker with it, and the handler's own
     * guard below covers only what runs inside the handler.
     */
    setTimeout(() => {
      if (response.destroyed) {
        return;
      }

      try {
        redirect();
      } catch {
        response.destroy();
      }
    }, delay);

    return;
  }

  if (requestUrl.pathname === SIGN_IN_PATH) {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });

    response.end(renderPage(SIGN_IN_PAGE_TITLE));

    return;
  }

  if (requestUrl.pathname.startsWith(CONTEXT_MENU_PATH)) {
    const [token, file] = requestUrl.pathname.slice(CONTEXT_MENU_PATH.length).split("/");

    if (file === "image.png") {
      response.writeHead(200, { "content-type": "image/png" });

      response.end(CONTEXT_MENU_IMAGE);
    } else if (file === "held-image.png") {
      const send = () => {
        response.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });

        response.end(CONTEXT_MENU_IMAGE);
      };

      // The page's own `<img>` is answered, so only a download of it has a gap before its response starts.
      if (request.headers["sec-fetch-dest"] === "image") {
        send();
      } else {
        whenReleased().then(send, () => response.destroy());
      }
    } else if (file === "large-data-image") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });

      response.end(renderLargeDataImagePage());
    } else {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });

      response.end(renderContextMenuPage(token ?? ""));
    }

    return;
  }

  if (requestUrl.pathname === "/download") {
    /*
     * The attachment disposition is what makes this a download rather than a
     * navigation, which is the whole point: it reaches Chromium's download
     * pipeline, and so `will-download` and the app's own handling of it.
     */
    response.writeHead(200, {
      "content-type": "text/plain",
      "content-disposition": `attachment; filename="${DOWNLOAD_FILE_NAME}"`,
    });

    response.end(DOWNLOAD_BODY);

    return;
  }

  if (requestUrl.pathname === GMAIL_LISTS_PATH) {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });

    response.end(renderGmailListsPage());

    return;
  }

  if (requestUrl.pathname === FILE_PATH) {
    const file = JSON.parse(requestUrl.searchParams.get("file") ?? "{}") as TestFile;

    serveFile(response, file, whenReleased).catch(() => response.destroy());

    return;
  }

  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });

  response.end(renderPage(decodeURIComponent(requestUrl.pathname.replace(/^\/app\//, ""))));
}

export type TestServer = {
  /** The origin to point a saved tab at, with an ephemeral port already resolved. */
  origin: string;
  /** The URL of a page carrying the given title. */
  pageUrl(pageTitle: string): string;
  /** The URL of a page with a link, an image, an email address and a text field, each carrying `token`. */
  contextMenuPageUrl(token: string): string;
  /** The URL of a page standing in for Gmail's list containers and their Refresh controls. */
  gmailListsUrl: string;
  /** The URL of a file sent as an attachment, delivered as it says. */
  fileUrl(file: TestFile): string;
  /** How many held responses are waiting on `releaseHeld`. */
  heldCount(): number;
  /** Lets every held response carry on. */
  releaseHeld(): void;
  /** What `MERU_TEST_GMAIL_URL` is set to, so that account views load this server. */
  gmailUrl: string;
  /**
   * The same, holding the redirect back for `delayMs` first, for a test that
   * needs the gap between a view being attached and its page arriving. A
   * loopback page leaves no gap of its own, so the one a test reads in has to
   * be the length it asked for.
   */
  slowGmailUrl(delayMs: number): string;
  /** The page an account view is redirected to, and so the URL it comes to rest on. */
  signInUrl: string;
  close(): Promise<void>;
};

export async function startTestServer(): Promise<TestServer> {
  let held: (() => void)[] = [];

  const whenReleased = () =>
    new Promise<void>((resolve) => {
      held.push(resolve);
    });

  const server: Server = createServer((request, response) => {
    /*
     * Guarded, because an exception thrown out of a `node:http` handler is an
     * uncaught exception: it takes down the Playwright worker rather than
     * failing the test that caused it, and the run then reports a worker that
     * died instead of an assertion. `decodeURIComponent` is the reachable way
     * in, on a path carrying a malformed percent escape.
     */
    try {
      respond(request, response, whenReleased);
    } catch {
      response.writeHead(400);

      response.end();
    }
  });

  // Port 0, so concurrent runs — and several agents do work on this repository
  // at once — cannot collide on a number chosen here.
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const { port } = server.address() as AddressInfo;

  const origin = `http://127.0.0.1:${port}`;

  return {
    origin,
    pageUrl(pageTitle) {
      return `${origin}/app/${encodeURIComponent(pageTitle)}`;
    },
    contextMenuPageUrl(token) {
      return `${origin}${CONTEXT_MENU_PATH}${token}`;
    },
    gmailListsUrl: `${origin}${GMAIL_LISTS_PATH}`,
    fileUrl(file) {
      return `${origin}${FILE_PATH}?file=${encodeURIComponent(JSON.stringify(file))}`;
    },
    heldCount() {
      return held.length;
    },
    releaseHeld() {
      const released = held;

      held = [];

      for (const release of released) {
        release();
      }
    },
    gmailUrl: `${origin}${GMAIL_PATH}`,
    slowGmailUrl(delayMs) {
      return `${origin}${GMAIL_PATH}${DELAY_PATH}${delayMs}`;
    },
    signInUrl: `http://localhost:${port}${SIGN_IN_PATH}`,
    close() {
      return new Promise<void>((resolve) => {
        /*
         * Connections closed first. A view that loaded a page holds its socket
         * open on keep-alive, and `close` alone waits for it — which hangs the
         * hook rather than failing it, because the view outlives this call and
         * lets go only when the app quits.
         */
        server.closeAllConnections();

        server.close(() => resolve());
      });
    },
  };
}
