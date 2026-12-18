import type { TabKey } from "#core/tabs.ts";
import type { PlainWindow, SwipeDirection } from "#platform/base-window.ts";
import type { Navigation } from "#platform/content-view.ts";

export interface SwipeNavigationDeps {
  mainWindow: Pick<PlainWindow, "onSwipe">;
  ownWindows: {
    onSwipe: (
      listener: (key: TabKey, direction: SwipeDirection) => void
    ) => void;
  };
  /**
   * Back and Forward as the titlebar's buttons run them, on the page of the
   * tab `key` names, or of the main window's front tab.
   */
  views: {
    navigation: (key?: TabKey) => Navigation | null;
    goBack: (key?: TabKey) => void;
    goForward: (key?: TabKey) => void;
  };
  /**
   * Whether a card or menu lies over the page of the tab `key` names, or of
   * the main window's front tab, which the swipe then leaves alone.
   */
  covered: (key?: TabKey) => boolean;
}

/**
 * A navigation swipe over a window takes the page it shows back or forward,
 * as Back and Forward do: the main window's front tab, or the tab of the own
 * window swiped over, whether or not that window has the keys.
 */
export const createSwipeNavigation = ({
  mainWindow,
  ownWindows,
  views,
  covered,
}: SwipeNavigationDeps) => {
  const step = (direction: SwipeDirection, key?: TabKey) => {
    const navigation = views.navigation(key);

    if (!navigation || covered(key)) {
      return;
    }

    if (direction === "left" && navigation.canGoBack) {
      views.goBack(key);
    } else if (direction === "right" && navigation.canGoForward) {
      views.goForward(key);
    }
  };

  mainWindow.onSwipe((direction) => {
    step(direction);
  });
  ownWindows.onSwipe((key, direction) => {
    step(direction, key);
  });
};
