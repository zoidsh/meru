import type { App } from "#core/apps.ts";
import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import {
  MEET_KEYS,
  focusMeetTab,
  followMeetOrder,
  meetTabs,
} from "#core/meet-call.ts";
import type { MeetToggle } from "#core/meet-call.ts";
import type { State } from "#core/state.ts";
import type { TabKey } from "#core/tabs.ts";
import type { DisplayAwake } from "#platform/display-awake.ts";
import type { GlobalShortcuts } from "#platform/global-shortcuts.ts";

/**
 * Clicks Meet's microphone or camera button, the first and second of its
 * mute buttons, as v3 did; a page without them is left alone.
 */
const TOGGLE: Record<MeetToggle, string> = {
  microphone: `document.querySelectorAll("button[data-is-muted]")[0]?.click();`,
  camera: `document.querySelectorAll("button[data-is-muted]")[1]?.click();`,
};

export interface MeetCallDeps {
  apps: readonly App[];
  state: () => State;
  /** Where the tab's page is now; nothing for a tab with no page. */
  pageUrl: (key: TabKey) => string | undefined;
  evaluate: (key: TabKey, expression: string) => Promise<unknown> | undefined;
  shortcuts: GlobalShortcuts;
  display: DisplayAwake;
  log: Log;
}

/**
 * While any Meet tab has a page, holds Meet's microphone and camera keys for
 * the whole system, acting on the newest Meet tab, and keeps the display
 * awake; `follow` after anything that changes which tabs have a page or
 * where they are, `focused` as a tab's own window takes focus.
 */
export const createMeetCall = ({
  apps,
  state,
  pageUrl,
  evaluate,
  shortcuts,
  display,
  log,
}: MeetCallDeps) => {
  let order: TabKey[] = [];
  let blocker: number | undefined;
  let disposed = false;

  const toggle = async (which: MeetToggle) => {
    const key = order.at(-1);

    if (!key) {
      return;
    }

    try {
      await evaluate(key, TOGGLE[which]);
    } catch (error) {
      log("meet-toggle-failed", { which, error: scrub.error(error) });
    }
  };

  const hold = () => {
    blocker = display.start();

    for (const which of ["microphone", "camera"] as const) {
      if (
        !shortcuts.register(MEET_KEYS[which], () => {
          void toggle(which);
        })
      ) {
        log("global-shortcut-refused", { accelerator: MEET_KEYS[which] });
      }
    }
  };

  const release = () => {
    if (blocker === undefined) {
      return;
    }

    display.stop(blocker);
    blocker = undefined;

    for (const accelerator of Object.values(MEET_KEYS)) {
      shortcuts.unregister(accelerator);
    }
  };

  return {
    follow: () => {
      if (disposed) {
        return;
      }

      order = followMeetOrder(order, meetTabs(apps, state(), pageUrl));

      if (order.length > 0 && blocker === undefined) {
        hold();
      } else if (order.length === 0) {
        release();
      }
    },
    focused: (key: TabKey) => {
      order = focusMeetTab(order, key);
    },
    dispose: () => {
      disposed = true;
      order = [];
      release();
    },
  };
};
