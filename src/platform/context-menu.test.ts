import type { Menu } from "electron";
import { describe, expect, it } from "vitest";

import { popupTemplate } from "./context-menu.ts";

const item = (label: string) => ({ label, enabled: true });

// More options in a tab's own window: its own items, then the application
// menu's menus, which main has keyed already.
const moreOptions = [
  item("Move to Main Window"),
  item("Copy URL"),
  item("Open in Default Browser"),
  { type: "separator" as const },
  { type: "applicationMenu" as const },
];

const applicationMenu = [
  "&Meru",
  "&Edit",
  "&View",
  "M&ail",
  "&Tabs",
  "&Window",
  "&Help",
].map((label) => ({ label, submenu: {} as Menu }));

describe(popupTemplate, () => {
  it("keys a popped up menu's own items on the letters the application menu's menus left, which keep theirs", () => {
    expect(
      popupTemplate(moreOptions, applicationMenu, "win32").map(
        ({ label }) => label
      )
    ).toStrictEqual([
      "M&ove to Main Window",
      "&Copy URL",
      "Open &in Default Browser",
      undefined,
      "&Meru",
      "&Edit",
      "&View",
      "M&ail",
      "&Tabs",
      "&Window",
      "&Help",
    ]);
  });

  it("leaves a menu's labels as they are on macOS", () => {
    expect(
      popupTemplate([item("Copy URL")], [], "darwin").map(({ label }) => label)
    ).toStrictEqual(["Copy URL"]);
  });
});
