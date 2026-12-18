import { describe, expect, it } from "vitest";

import { marksOutOfOffice, titlebarButtonsShown } from "./titlebar-buttons.ts";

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

describe(marksOutOfOffice, () => {
  it("marks an out-of-office profile's button only where profile buttons show, two profiles or more", () => {
    expect([
      marksOutOfOffice(2, true),
      marksOutOfOffice(5, true),
      marksOutOfOffice(1, true),
      marksOutOfOffice(2, false),
    ]).toStrictEqual([true, true, false, false]);
  });
});

describe(titlebarButtonsShown, () => {
  it("shows every button where it would show anyway, the out-of-office one giving way to the profile buttons' mark", () => {
    expect(titlebarButtonsShown(ALL, AT_REST)).toStrictEqual({
      ...ALL,
      outOfOffice: false,
    });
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

  it("shows the out-of-office button only with one profile, while it is out of office and its banner is hidden", () => {
    const one = { ...AT_REST, profileCount: 1 };

    expect([
      titlebarButtonsShown(ALL, one).outOfOffice,
      titlebarButtonsShown(ALL, { ...one, profileCount: 0 }).outOfOffice,
      titlebarButtonsShown(ALL, AT_REST).outOfOffice,
      titlebarButtonsShown(ALL, { ...one, outOfOffice: false }).outOfOffice,
      titlebarButtonsShown({ ...ALL, outOfOffice: false }, one).outOfOffice,
    ]).toStrictEqual([true, true, false, false, false]);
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
