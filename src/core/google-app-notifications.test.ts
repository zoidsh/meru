import { describe, expect, it } from "vitest";

import {
  PAGE_BODY_MAX,
  PAGE_TITLE_MAX,
  googleAppNotice,
  plainLine,
} from "./google-app-notifications.ts";

describe(plainLine, () => {
  it("makes each run of controls one space and trims the ends", () => {
    expect(plainLine("\n Standup\r\n\tRoom 4\u0007 ", 100)).toBe(
      "Standup Room 4"
    );
  });

  it("makes the line and paragraph separators spaces too", () => {
    expect(plainLine("Standup\u2028Room 4\u2029Floor 2", 100)).toBe(
      "Standup Room 4 Floor 2"
    );
  });

  it("drops the characters that show as nothing", () => {
    expect(plainLine("\uFEFFSt\u200Band\u200C\u200Dup\u2060", 100)).toBe(
      "Standup"
    );
  });

  it("drops the marks that would reorder what shows", () => {
    expect(plainLine("Invoice \u202Efdp.exe\u202C", 100)).toBe(
      "Invoice fdp.exe"
    );
  });

  it("cuts a long line at the most it shows, ending with an ellipsis, and never inside a character", () => {
    expect(plainLine("abcdef", 4)).toBe("abc…");
    expect(plainLine("ab😀😀😀", 4)).toBe("ab😀…");
    expect(plainLine("abcd", 4)).toBe("abcd");
  });
});

describe(googleAppNotice, () => {
  const page = { title: "Standup", body: "10:00 – 10:15\nRoom 4" };

  it("titles it with the app's name, the page's title and body as its lines", () => {
    expect(
      googleAppNotice("Calendar", page, {
        profileName: undefined,
        hasSubtitle: true,
      })
    ).toStrictEqual({
      title: "Calendar",
      body: "Standup\n10:00 – 10:15 Room 4",
    });
  });

  it("names the profile in the subtitle on macOS, else atop the body, as new mail does", () => {
    expect(
      googleAppNotice("Meet", page, { profileName: "Work", hasSubtitle: true })
    ).toStrictEqual({
      title: "Meet",
      subtitle: "Work",
      body: "Standup\n10:00 – 10:15 Room 4",
    });
    expect(
      googleAppNotice("Meet", page, { profileName: "Work", hasSubtitle: false })
    ).toStrictEqual({
      title: "Meet",
      body: "Work\nStandup\n10:00 – 10:15 Room 4",
    });
  });

  it("leaves out an empty title or body and caps each", () => {
    const { body } = googleAppNotice(
      "Calendar",
      { title: "x".repeat(PAGE_TITLE_MAX + 5), body: " " },
      { profileName: undefined, hasSubtitle: true }
    );

    expect([...body]).toHaveLength(PAGE_TITLE_MAX);
    expect(
      googleAppNotice(
        "Calendar",
        { title: "", body: "y".repeat(PAGE_BODY_MAX * 2) },
        { profileName: undefined, hasSubtitle: true }
      ).body
    ).toHaveLength(PAGE_BODY_MAX);
  });
});
