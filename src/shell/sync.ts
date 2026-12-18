import type { ShellBridge } from "#contract/shell.ts";
import { createRendererSync } from "#shared/sync.ts";

declare global {
  interface Window {
    meru: ShellBridge;
  }
}

const sync = createRendererSync(
  () => window.meru,
  [
    "profiles",
    "tabs",
    "sidebar",
    "appearance",
    "titlebarApps",
    "shortcuts",
    "ariaShortcuts",
    "navigation",
    "doNotDisturb",
    "applicationMenu",
    "overlay",
    "inbox",
    "downloads",
    "windows",
    "screenPicker",
    "language",
    "pro",
  ]
);

export const { followLanguage } = sync;

export const useShellState = sync.useSlice;

export const shellCalls = sync.calls;
