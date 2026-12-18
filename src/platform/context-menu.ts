import { Menu } from "electron";
import type {
  BaseWindow,
  MenuItemConstructorOptions,
  WebFrameMain,
} from "electron";

import {
  accessKeyOf,
  withAccessKeys,
  withoutAccessKey,
} from "#core/access-keys.ts";
import type { MenuPoint } from "#core/context-menu.ts";
import type { Platform } from "#core/platform.ts";

/** An item of a native menu, its label already in the person's language. */
export type ContextMenuItem =
  | {
      label: string;
      enabled: boolean;
      /** A checkbox item's state; none for an item that is not one. */
      checked?: boolean;
      /**
       * The shortcut it shows, an Electron accelerator. Shown only: the
       * registry's commands hear the keys, so a menu never registers it.
       */
      accelerator?: string;
      /** None for a line that only says something; what it gives is ignored. */
      click?: () => unknown;
      /**
       * Makes the item macOS's Share submenu for these addresses, which the
       * system fills and acts on, so the item has no click. macOS alone.
       */
      share?: { urls: readonly string[] };
    }
  | { type: "separator" };

/**
 * An item of a popped up menu: one of the above, or the application menu's
 * menus, each as a submenu, in its place.
 */
export type PopupItem = ContextMenuItem | { type: "applicationMenu" };

export interface ContextMenus {
  /**
   * Pops the menu up in `window`, at `at` in its content area or at the
   * pointer; a page's menu names the `frame` it was asked for in.
   */
  popup: (
    window: BaseWindow,
    items: readonly PopupItem[],
    at?: MenuPoint,
    frame?: WebFrameMain
  ) => void;
  /**
   * Pops the application menu up in `window` at `at` in its content area,
   * all its menus as submenus, or closes it if that popup is open.
   */
  toggleApplicationMenu: (window: BaseWindow, at: MenuPoint) => void;
}

const template = (
  item: PopupItem,
  applicationMenu: readonly { label: string; submenu?: Menu | null }[]
): MenuItemConstructorOptions[] => {
  if ("type" in item) {
    return item.type === "separator"
      ? [{ type: "separator" }]
      : applicationMenu.flatMap(({ label, submenu }) =>
          submenu ? [{ label, submenu }] : []
        );
  }

  if (item.share) {
    return [
      {
        label: item.label,
        enabled: item.enabled,
        role: "shareMenu",
        sharingItem: { urls: [...item.share.urls] },
      },
    ];
  }

  return [
    {
      label: item.label,
      enabled: item.enabled,
      ...(item.checked !== undefined && {
        type: "checkbox" as const,
        checked: item.checked,
      }),
      ...(item.accelerator !== undefined && {
        accelerator: item.accelerator,
        registerAccelerator: false,
      }),
      ...(item.click && { click: item.click }),
    },
  ];
};

/**
 * The popped up menu's template, its items keyed after the application
 * menu's menus are in place, so the window's own items take the letters
 * those menus left.
 */
export const popupTemplate = (
  items: readonly PopupItem[],
  applicationMenu: readonly { label: string; submenu?: Menu | null }[],
  platform: Platform
) =>
  withAccessKeys(
    items.flatMap((item) => template(item, applicationMenu)),
    platform
  );

const platform = process.platform as Platform;

/** Native menus, as the system draws them. */
export const createContextMenus = (): ContextMenus => {
  let open: Menu | undefined;

  return {
    popup: (window, items, at, frame) => {
      Menu.buildFromTemplate(
        popupTemplate(items, Menu.getApplicationMenu()?.items ?? [], platform)
      ).popup({
        window,
        ...(at && { x: at.x, y: at.y }),
        ...(frame && { frame }),
      });
    },
    toggleApplicationMenu: (window, at) => {
      if (open) {
        open.closePopup(window);

        return;
      }

      const menu = Menu.getApplicationMenu();

      if (!menu) {
        return;
      }

      open = menu;
      menu.popup({
        window,
        x: at.x,
        y: at.y,
        callback: () => {
          open = undefined;
        },
      });
    },
  };
};

/** A menu the end-to-end build popped up, as a test reads and chooses from it. */
interface CapturedContextMenu {
  /** The window's id, as `BaseWindow.fromId` takes it. */
  windowId: number;
  at: MenuPoint | null;
  items: (
    | {
        /** Without its access key's mark, as a test names the item. */
        label: string;
        /** The letter the item's access key is, lower case, if it has one. */
        accessKey: string | null;
        enabled: boolean;
        checked: boolean | null;
        accelerator: string | null;
        /** What a Share item shares; null for any other item. */
        share: string[] | null;
      }
    | { separator: true }
  )[];
  /** Clicks the enabled item with this label, as choosing it would. */
  choose: (label: string) => void;
}

/** The application menu's top-level menus, as a captured menu lists them. */
const applicationMenuItems = () =>
  (Menu.getApplicationMenu()?.items ?? []).map((item) => ({
    label: withoutAccessKey(item.label, platform),
    accessKey: accessKeyOf(item.label, platform) ?? null,
    enabled: item.enabled,
    checked: null,
    accelerator: null,
    share: null,
  }));

/**
 * The end-to-end build's menus, which never reach the screen, so popping
 * one up never brings the app forward. Each is added to the main process's
 * global under `meruTestContextMenus`, the last popped up last.
 */
export const createCapturedContextMenus = (): ContextMenus => {
  const captured: CapturedContextMenu[] = [];

  Reflect.set(globalThis, "meruTestContextMenus", captured);

  return {
    popup: (window, items, at) => {
      const shown = popupTemplate(
        items,
        Menu.getApplicationMenu()?.items ?? [],
        platform
      );

      captured.push({
        windowId: window.id,
        at: at ?? null,
        items: shown.map((item) =>
          item.type === "separator"
            ? { separator: true as const }
            : {
                label: withoutAccessKey(item.label ?? "", platform),
                accessKey: accessKeyOf(item.label ?? "", platform) ?? null,
                enabled: item.enabled ?? true,
                checked:
                  item.type === "checkbox" ? (item.checked ?? false) : null,
                accelerator:
                  typeof item.accelerator === "string"
                    ? item.accelerator
                    : null,
                share: item.sharingItem?.urls ?? null,
              }
        ),
        choose: (label) => {
          const item = shown.find(
            (candidate) =>
              candidate.type !== "separator" &&
              candidate.submenu === undefined &&
              withoutAccessKey(candidate.label ?? "", platform) === label
          );

          if (!item?.enabled) {
            throw new Error(`The menu has no enabled item ${label}`);
          }

          if (item.role === "shareMenu") {
            throw new Error(`${label} is the system's share menu`);
          }

          // Our items' clicks take no arguments, which Electron's would pass.
          (item.click as (() => unknown) | undefined)?.();
        },
      });
    },
    // Recorded as a menu of its top-level menus, so a test sees which
    // menu it was; none is ever open, so each press records one.
    toggleApplicationMenu: (window, at) => {
      captured.push({
        windowId: window.id,
        at,
        items: applicationMenuItems(),
        choose: (label) => {
          throw new Error(`The application menu's ${label} is a submenu`);
        },
      });
    },
  };
};
