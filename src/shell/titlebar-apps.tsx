import { useLingui } from "@lingui/react/macro";
import { LayoutGridIcon } from "lucide-react";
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

const toggleLauncher = () => {
  shellCalls().toggleTitlebarApps({});
};

/**
 * The one button that opens the chosen-apps launcher, pressed while it is
 * open. A modified click opens it as a plain one, and so does the middle
 * button, which fires no click.
 */
const TitlebarAppsLauncherButton = () => {
  const { t } = useLingui();
  const launcherOpen = useShellState("overlay")?.kind === "titlebar-apps";

  return (
    <TitlebarButton
      data-opens="titlebar-apps"
      pressed={launcherOpen}
      label={t({
        message: "Open Google app",
        comment:
          "Tooltip and accessible name of the button, in the title bar or at the foot of the sidebar, that opens a launcher listing only the Google apps chosen for this profile; also that launcher's accessible name",
      })}
      onClick={toggleLauncher}
      onAuxClick={(event) => {
        if (event.button === 1) {
          toggleLauncher();
        }
      }}
    >
      <LayoutGridIcon />
    </TitlebarButton>
  );
};

/**
 * The selected profile's Google app buttons where the title bar draws
 * them: one per shown app, or the one button opening the chosen-apps
 * launcher; nothing in any other place.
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

  if (control?.place !== "titlebar") {
    return null;
  }

  if (control.form === "launcher") {
    return <TitlebarAppsLauncherButton />;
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
