import { describe, expect, it } from "vitest";

import { titlebarButtonsShown } from "./titlebar-buttons.ts";

const ALL = {
  sidebar: true,
  newTab: true,
  unifiedInbox: true,
  savedSearches: true,
  downloads: true,
  doNotDisturb: true,
  outOfOffice: true,
};

const NONE = {
  sidebar: false,
  newTab: false,
  unifiedInbox: false,
  savedSearches: false,
  downloads: false,
  doNotDisturb: false,
  outOfOffice: false,
};

const AT_REST = {
  sidebarShown: false,
  profileCount: 2,
  gmailActive: true,
  doNotDisturbOn: false,
  outOfOffice: true,
};

describe(titlebarButtonsShown, () => {
  it("shows every button where it would show anyway", () => {
    expect(titlebarButtonsShown(ALL, AT_REST)).toStrictEqual(ALL);
  });

  it("hides each one turned off", () => {
    expect(titlebarButtonsShown(NONE, AT_REST)).toStrictEqual(NONE);
  });

  it("never shows New tab beside the sidebar, Unified inbox with one profile or Saved searches away from Gmail, whatever the choice", () => {
    expect(
      titlebarButtonsShown(ALL, {
        ...AT_REST,
        sidebarShown: true,
        profileCount: 1,
        gmailActive: false,
      })
    ).toStrictEqual({
      ...ALL,
      newTab: false,
      unifiedInbox: false,
      savedSearches: false,
    });
  });

  it("shows the out-of-office button only while the profile in view is out of office and its banner is hidden, with one profile or several", () => {
    expect([
      titlebarButtonsShown(ALL, AT_REST).outOfOffice,
      titlebarButtonsShown(ALL, { ...AT_REST, profileCount: 1 }).outOfOffice,
      titlebarButtonsShown(ALL, { ...AT_REST, outOfOffice: false }).outOfOffice,
      titlebarButtonsShown({ ...ALL, outOfOffice: false }, AT_REST).outOfOffice,
    ]).toStrictEqual([true, true, false, false]);
  });

  it("lets the sidebar's toggle show only where the sidebar may", () => {
    expect([
      titlebarButtonsShown(ALL, AT_REST).sidebar,
      titlebarButtonsShown({ ...ALL, sidebar: false }, AT_REST).sidebar,
    ]).toStrictEqual([true, false]);
  });

  it("shows Do Not Disturb's moon while it holds, hidden or not, and hides it again once it ends", () => {
    expect(
      [true, false].map(
        (doNotDisturbOn) =>
          titlebarButtonsShown(NONE, { ...AT_REST, doNotDisturbOn })
            .doNotDisturb
      )
    ).toStrictEqual([true, false]);
  });
});
