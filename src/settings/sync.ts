import type { SettingsBridge } from "#contract/settings.ts";
import { createRendererSync } from "#shared/sync.ts";

// Read rather than declared on `Window`, where the shell declares its own,
// which one type check of both renderers sees.
const sync = createRendererSync(
  () => Reflect.get(window, "meru") as unknown as SettingsBridge,
  [
    "settings",
    "doNotDisturb",
    "profiles",
    "lockedProfiles",
    "proRequired",
    "general",
    "trustedSites",
    "advanced",
    "windowControls",
    "userStylesFile",
    "about",
    "updates",
    "shortcuts",
    "page",
    "language",
    "entitlement",
    "licenseRequest",
    "applicationMenu",
  ]
);

export const { followLanguage } = sync;

export const useSettingsState = sync.useSlice;

export const settingsCalls = sync.calls;
