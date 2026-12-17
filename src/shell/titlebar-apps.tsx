import { cn } from "cn";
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
import { Button } from "#ui/button.tsx";

import { useOpenGoogleAppLabel } from "./open-google-app-label.ts";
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

/** The middle button fires no click, so it opens the launcher here. */
const onLauncherAuxClick = (event: MouseEvent) => {
  if (event.button === 1) {
    toggleLauncher();
  }
};

const useLauncherOpen = () =>
  useShellState("overlay")?.kind === "titlebar-apps";

/** The selected profile's shown apps, and where and in which form they are drawn. */
const useControl = (buttonsFit = true) => {
  const apps = useShellState("titlebarApps");
  const sidebar = useShellState("sidebar")?.state ?? "hidden";

  return {
    apps: apps?.apps ?? [],
    control:
      apps &&
      titlebarAppsControl({
        shown: apps.apps.length,
        display: apps.display,
        placement: apps.placement,
        sidebar,
        buttonsFit,
      }),
  };
};

/**
 * The one button that opens the chosen-apps launcher, pressed while it is
 * open. A modified click opens it as a plain one, and so does the middle
 * button.
 */
const TitlebarAppsLauncherButton = () => {
  const label = useOpenGoogleAppLabel();

  return (
    <TitlebarButton
      data-opens="titlebar-apps"
      pressed={useLauncherOpen()}
      label={label}
      onClick={toggleLauncher}
      onAuxClick={onLauncherAuxClick}
    >
      <LayoutGridIcon />
    </TitlebarButton>
  );
};

/**
 * The one button at the sidebar's foot, under New tab, while the control
 * is there: a tile when narrow, a row when wide, drawn as New tab is. It
 * takes clicks as the title bar's does.
 */
export const SidebarTitlebarApps = ({ wide }: { wide: boolean }) => {
  const label = useOpenGoogleAppLabel();
  const launcherOpen = useLauncherOpen();
  const { control } = useControl();

  if (control?.place !== "sidebar") {
    return null;
  }

  return (
    <Button
      data-opens="titlebar-apps"
      variant={launcherOpen ? "secondary" : "ghost"}
      size={wide ? "sm" : "icon-sm"}
      aria-pressed={launcherOpen}
      title={label}
      className={cn(
        "font-medium",
        wide && "w-full justify-start gap-2",
        !launcherOpen && "text-muted-foreground"
      )}
      onClick={toggleLauncher}
      onAuxClick={onLauncherAuxClick}
    >
      <LayoutGridIcon aria-hidden />
      <span className={wide ? "truncate" : "sr-only"}>{label}</span>
    </Button>
  );
};

/**
 * The selected profile's Google app buttons where the title bar draws
 * them: one per shown app, or the one button opening the chosen-apps
 * launcher, which also stands in for the buttons while they do not fit;
 * nothing in any other place.
 */
export const TitlebarApps = ({ buttonsFit }: { buttonsFit: boolean }) => {
  const { apps, control } = useControl(buttonsFit);

  if (control?.place !== "titlebar") {
    return null;
  }

  if (control.form === "launcher") {
    return <TitlebarAppsLauncherButton />;
  }

  return apps.map((appId) => (
    <TitlebarButton
      key={appId}
      data-titlebar-app
      label={NAMES[appId]}
      onClick={onClick(appId)}
      onAuxClick={onClick(appId)}
      onKeyDown={onKeyDown(appId)}
    >
      <AppIcon app={appId} aria-hidden />
    </TitlebarButton>
  ));
};
