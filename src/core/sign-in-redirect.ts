import type { App, AppId } from "./apps.ts";

/**
 * Google's marketing sites, which it redirects a signed-out session's app
 * page to, where there is no way to sign in.
 */
export const LANDING_ORIGINS: readonly string[] = [
  "https://www.google.com",
  "https://workspace.google.com",
];

/**
 * Marketing pages a signed-out tab of one app is sent to on a site people
 * also read signed in, so each is caught only in that app's tab and only
 * as that page, never as its origin.
 */
export const APP_LANDING_PAGES: Readonly<
  Partial<Record<AppId, readonly { origin: string; path: RegExp }[]>>
> = {
  classroom: [
    {
      origin: "https://edu.google.com",
      path: /^\/(?:intl\/[\w-]{2,20}\/)?workspace-for-education\/products\/classroom\/?$/u,
    },
  ],
};

/**
 * An app's own page on a landing origin, which its tab is let through to:
 * Google sends Voice's home there for an account without Voice, signed in
 * or not, so sending it to sign-in would only come back to it.
 */
export const APP_OWN_LANDING_PAGES: Readonly<
  Partial<Record<AppId, readonly { origin: string; path: RegExp }[]>>
> = {
  voice: [
    {
      origin: "https://workspace.google.com",
      path: /^\/(?:intl\/[\w-]{2,20}\/)?products\/voice\/?$/u,
    },
  ],
};

/** Redirects guarded within the window before one is let through as a loop. */
export const SIGN_IN_REDIRECT_LIMIT = 3;

export const SIGN_IN_REDIRECT_WINDOW_MS = 60_000;

/** Where Google sets a sign-in's cookie for its own origin, `SetSID`. */
const ACCOUNTS = { origin: "https://www.google.com", path: "/accounts/" };

/**
 * Google's sign-in for a tab of `app`: Gmail's as v3 had it, any other
 * app's coming back to the app's home once signed in.
 */
export const signInUrl = (app: App, signInOrigin: string) =>
  app.id === "gmail"
    ? `${signInOrigin}/ServiceLogin?service=mail`
    : `${signInOrigin}/ServiceLogin?continue=${encodeURIComponent(app.home)}`;

/** Where a tab's redirect to `url` goes instead, if it is to a landing page. */
export const signInTarget = (
  url: string,
  {
    landingOrigins,
    signInOrigin,
    app,
  }: { landingOrigins: readonly string[]; signInOrigin: string; app: App }
) => {
  const parsed = URL.parse(url);

  if (!parsed) {
    return;
  }

  const isPageOf = (pages: typeof APP_LANDING_PAGES) =>
    (pages[app.id] ?? []).some(
      (page) => page.origin === parsed.origin && page.path.test(parsed.pathname)
    );

  if (isPageOf(APP_OWN_LANDING_PAGES)) {
    return;
  }

  if (
    !isPageOf(APP_LANDING_PAGES) &&
    (!landingOrigins.includes(parsed.origin) ||
      (parsed.origin === ACCOUNTS.origin &&
        parsed.pathname.startsWith(ACCOUNTS.path)))
  ) {
    return;
  }

  return signInUrl(app, signInOrigin);
};

/**
 * Whether a redirect may be guarded, given the times earlier ones were. A
 * time after `now`, left by a clock set back, is not counted, or it would
 * hold the guard off until the clock caught up.
 */
export const allowsGuard = (times: readonly number[], now: number) =>
  times.filter((time) => time <= now && now - time < SIGN_IN_REDIRECT_WINDOW_MS)
    .length < SIGN_IN_REDIRECT_LIMIT;
