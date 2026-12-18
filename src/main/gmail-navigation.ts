import { COMPOSE_HASH } from "#core/gmail-hash.ts";

export interface GmailNavigationDeps {
  /** Sends the profile's Gmail page to `hash`; false when no page took it. */
  send: (profileId: string, hash: string) => boolean;
  /** Asks the profile's Gmail page to open a new email in its pop-out. */
  composeWindow: (profileId: string) => void;
  /** Whether Compose in a new window is on, as the run reads it. */
  composeInWindow: () => boolean;
  /** Selects the profile's Gmail tab, then the profile, and closes the inbox. */
  jumpTo: (profileId: string) => Promise<unknown>;
  /** Loads `url` in the profile's Gmail tab, selected as `jumpTo` selects it. */
  openMessage: (profileId: string, url: string) => Promise<unknown>;
  /**
   * Brings forward the window that shows the profile's Gmail, its own or
   * the main one, as a notification's click does.
   */
  reveal: (profileId: string) => void;
  /** The profile's Gmail home, or the suite's stand-in's. */
  home: (profileId: string) => string;
}

/**
 * Takes a profile's Gmail to a place in it: the open page moves there by its
 * hash, so nothing reloads; a tab with no page on Gmail yet, unloaded or on
 * sign-in, loads Gmail's home at that hash. Compose, while Compose in a new
 * window is on, asks the page for Gmail's pop-out instead, once Gmail's tab
 * shows, so the pop-out comes out over the window revealed for it.
 */
export const createGmailNavigation =
  ({
    send,
    composeWindow,
    composeInWindow,
    jumpTo,
    openMessage,
    reveal,
    home,
  }: GmailNavigationDeps) =>
  async (profileId: string, hash: string) => {
    if (hash === COMPOSE_HASH && composeInWindow()) {
      await jumpTo(profileId);
      reveal(profileId);
      composeWindow(profileId);

      return;
    }

    await (send(profileId, hash)
      ? jumpTo(profileId)
      : openMessage(profileId, `${home(profileId)}${hash}`));
    // On macOS a closed window is only hidden, and would go on hiding the page.
    reveal(profileId);
  };
