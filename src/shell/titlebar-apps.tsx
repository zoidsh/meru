import type { KeyboardEvent, MouseEvent } from "react";

import { APPS } from "#core/apps.ts";
import type { AppId } from "#core/apps.ts";
import type { OpenHow } from "#core/tabs.ts";
import {
  clickRequest,
  keyRequest,
  titlebarAppsControl,
} from "#core/titlebar-apps.ts";
import type { TitlebarAppId } from "#core/titlebar-apps.ts";
import { AppIcon } from "#shared/app-icon.tsx";

import { shellPlatform } from "./platform.ts";
import { shellCalls, useShellState } from "./sync.ts";
import { TitlebarButton } from "./titlebar-button.tsx";

const NAMES = Object.fromEntries(
  APPS.map((app) => [app.id, app.name])
) as Record<AppId, string>;

const open = (appId: TitlebarAppId, how: OpenHow | undefined) => {
  if (how) {
    shellCalls().openTitlebarApp({ appId, how });
  }
};

const onClick = (appId: TitlebarAppId) => (event: MouseEvent) => {
  open(appId, clickRequest(shellPlatform(), event));
};

/**
 * A key with Cmd, Ctrl or Shift held opens as asked here, and its own click,
 * which would carry the same keys, is prevented; plain Enter and Space are
 * left to the button's click. A held key opens once, not once per repeat.
 */
const onKeyDown = (appId: TitlebarAppId) => (event: KeyboardEvent) => {
  const how = keyRequest(shellPlatform(), event);

  if (how && (event.metaKey || event.ctrlKey || event.shiftKey)) {
    event.preventDefault();

    if (!event.repeat) {
      open(appId, how);
    }
  }
};

/**
 * The selected profile's Google app buttons, one per shown app, where the
 * title bar draws them; nothing in any other place or form.
 */
export const TitlebarApps = () => {
  const apps = useShellState("titlebarApps");
  const sidebar = useShellState("sidebar")?.state ?? "hidden";

  if (!apps) {
    return null;
  }

  const control = titlebarAppsControl({
    shown: apps.apps.length,
    display: apps.display,
    placement: apps.placement,
    sidebar,
  });

  if (control?.place !== "titlebar" || control.form !== "buttons") {
    return null;
  }

  return apps.apps.map((appId) => (
    <TitlebarButton
      key={appId}
      label={NAMES[appId]}
      onClick={onClick(appId)}
      onAuxClick={onClick(appId)}
      onKeyDown={onKeyDown(appId)}
    >
      <AppIcon app={appId} aria-hidden />
    </TitlebarButton>
  ));
};
