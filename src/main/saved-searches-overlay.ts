import type { Log } from "#core/log.ts";
import { savedSearches } from "#core/saved-searches.ts";
import type { State } from "#core/state.ts";

import type { Overlays } from "./overlay.ts";

/**
 * Saved searches over the selected profile's Gmail, which lists that
 * profile's searches; choosing one closes it, and the search runs as its
 * menu item runs it.
 */
export const createSavedSearchesOverlay = ({
  state,
  overlays,
  log,
}: {
  state: () => State;
  overlays: Pick<Overlays, "open" | "close" | "current">;
  log: Log;
}) => {
  const current = () => {
    const open = overlays.current();

    return open?.kind === "saved-searches" ? open : undefined;
  };

  return {
    isOpen: () => current() !== undefined,
    /** Opens it over the selected profile, replacing any other, or closes it. */
    setOpen: (open: boolean) => {
      if (open) {
        overlays.open({
          kind: "saved-searches",
          profileId: state().selectedProfileId,
        });
      } else if (current()) {
        overlays.close();
      }
    },
    /**
     * Closes it for search `id` to run, only one it lists, so a shell cannot
     * name another profile's; whether it was.
     */
    choose: (id: string) => {
      const open = current();

      if (
        !open ||
        !savedSearches(state(), open.profileId).some(
          (search) => search.id === id
        )
      ) {
        log("saved-search-refused", { reason: "not-listed" });

        return false;
      }

      overlays.close();

      return true;
    },
  };
};

export type SavedSearchesOverlay = ReturnType<
  typeof createSavedSearchesOverlay
>;
