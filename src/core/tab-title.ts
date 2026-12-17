import { findApp } from "./apps.ts";
import type { App } from "./apps.ts";

/**
 * The title Meru shows for a tab: its page's title with the first "Google
 * <app>" shortened to the app's name, as the rest of Meru names an app, or
 * the app's name while the page has none. Only Google's English titles
 * match; the stored title stays the page's own.
 */
export const shownTabTitle = (
  tab: { title: string; app: string },
  apps: readonly App[]
) => {
  const name = findApp(apps, tab.app)?.name;

  if (!tab.title) {
    return name ?? tab.app;
  }

  return name ? tab.title.replace(`Google ${name}`, name) : tab.title;
};
