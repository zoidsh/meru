/** Whether Settings lets each titlebar button show. */
export interface TitlebarButtonChoices {
  /** Whether the sidebar may show at all, and with it its toggle. */
  sidebar: boolean;
  newTab: boolean;
  unifiedInbox: boolean;
  savedSearches: boolean;
  downloads: boolean;
  doNotDisturb: boolean;
  /** Whether Gmail's out-of-office banner is hidden, which the free version never has. */
  outOfOffice: boolean;
}

/**
 * Which of the titlebar's right-hand buttons show. A choice only ever hides:
 * New tab still needs the sidebar hidden, Unified inbox two profiles and
 * Saved searches Gmail the active tab. Do Not Disturb's moon shows while it
 * holds whatever the choice, so nothing silences notifications with nothing
 * on screen saying so. The out-of-office button stands for the banner its
 * hide took away, so it shows only while the profile in view is out of
 * office and the banner is hidden.
 */
export const titlebarButtonsShown = (
  choices: TitlebarButtonChoices,
  {
    sidebarShown,
    profileCount,
    gmailActive,
    doNotDisturbOn,
    outOfOffice,
  }: {
    sidebarShown: boolean;
    profileCount: number;
    gmailActive: boolean;
    doNotDisturbOn: boolean;
    /** Whether the selected profile's Gmail shows its out-of-office banner. */
    outOfOffice: boolean;
  }
) => ({
  sidebar: choices.sidebar,
  newTab: choices.newTab && !sidebarShown,
  unifiedInbox: choices.unifiedInbox && profileCount >= 2,
  savedSearches: choices.savedSearches && gmailActive,
  downloads: choices.downloads,
  doNotDisturb: choices.doNotDisturb || doNotDisturbOn,
  outOfOffice: choices.outOfOffice && outOfOffice,
});
