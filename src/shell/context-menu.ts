import type { KeyboardEvent } from "react";

/** Shift+F10 or the Menu key, which open a focused control's menu beside it. */
export const isMenuKey = (event: KeyboardEvent) =>
  event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);

/**
 * A `contextmenu` the keyboard made, which carries no button. Chromium on
 * Windows sends one on the key's release even when its press was handled,
 * so a control that opens its menu on the press drops it.
 */
export const isKeyMadeMenu = (event: Pick<MouseEvent, "button">) =>
  event.button === -1;

/** What of an element the sidebar's empty-space test reads. */
export interface MenuTarget {
  tagName: string;
  getAttribute: (name: string) => string | null;
  dataset: Readonly<Record<string, string | undefined>>;
  parentElement: MenuTarget | null;
}

/**
 * A control of the sidebar, which has a menu of its own or none: a tab, a
 * split's box, a button or a link.
 */
const isControl = (element: MenuTarget) =>
  element.tagName === "BUTTON" ||
  element.tagName === "A" ||
  element.getAttribute("role") === "tab" ||
  element.dataset.splitBox !== undefined;

/**
 * Whether a right click in the sidebar landed on its empty space, the room
 * around and between its controls, and no control's own menu handled it. A
 * menu the keyboard made opens none: the keys reach Reopen Closed Tab
 * through the Tabs menu.
 */
export const onEmptySpace = (event: {
  button: number;
  defaultPrevented: boolean;
  target: MenuTarget | null;
}) => {
  if (event.defaultPrevented || isKeyMadeMenu(event)) {
    return false;
  }

  for (let at = event.target; at; at = at.parentElement) {
    if (isControl(at)) {
      return false;
    }
  }

  return true;
};

/** A point of the window in whole CSS pixels, as main takes a menu's. */
export const wholePoint = (x: number, y: number) => ({
  x: Math.max(0, Math.round(x)),
  y: Math.max(0, Math.round(y)),
});
