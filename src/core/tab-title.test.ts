import { describe, expect, it } from "vitest";

import { APPS } from "./apps.ts";
import { shownTabTitle } from "./tab-title.ts";

const shown = (title: string, app: string) =>
  shownTabTitle({ title, app }, APPS);

describe(shownTabTitle, () => {
  it.each([
    ["Google Calendar - Week", "calendar", "Calendar - Week"],
    ["My Google Calendar notes", "calendar", "My Calendar notes"],
    [
      "Google Calendar - Google Calendar",
      "calendar",
      "Calendar - Google Calendar",
    ],
    ["Google Docs", "sheets", "Google Docs"],
    ["google calendar - Week", "calendar", "google calendar - Week"],
    ["Google Kalender - Woche", "calendar", "Google Kalender - Woche"],
    [
      "Inbox (3) - someone@example.com - Gmail",
      "gmail",
      "Inbox (3) - someone@example.com - Gmail",
    ],
    ["Google Calendar", "unknown", "Google Calendar"],
  ])("shows %j in a tab of %s as %j", (title, app, expected) => {
    expect(shown(title, app)).toBe(expected);
  });

  it("names a tab whose page has no title after its app, or its id when the app is unknown", () => {
    expect(shown("", "calendar")).toBe("Calendar");
    expect(shown("", "unknown")).toBe("unknown");
  });
});
