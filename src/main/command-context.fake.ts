import { newProfile } from "#core/state.ts";
import type { State } from "#core/state.ts";

import type { CommandContext } from "./commands.ts";

export const oneProfile: State = {
  version: 1,
  profiles: [newProfile("a", "Default")],
  selectedProfileId: "a",
};

/** A context in the main window with one profile, every capability and nothing open. */
export const contextOf = (): CommandContext => ({
  state: oneProfile,
  ownWindow: undefined,
  settingsFocused: false,
  settingsHistory: undefined,
  doNotDisturb: undefined,
  can: () => true,
  canUpdate: true,
  inboxOpen: false,
  downloadsOpen: false,
  openAppOpen: false,
  savedSearchesOpen: false,
  sidebarShown: false,
  canReopen: false,
  gmailReady: true,
  navigation: null,
  selectedTabAsleep: false,
  findable: false,
  canFindAgain: false,
  bookmarked: undefined,
  zoomable: true,
  search: undefined,
});
