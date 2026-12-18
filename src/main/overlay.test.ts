import { describe, expect, it, vi } from "vitest";

import { recordInto } from "#core/log.fake.ts";
import { TOAST_DURATION } from "#core/overlay.ts";
import type { Overlay } from "#core/overlay.ts";
import { newProfile, selectProfile } from "#core/state.ts";
import type { State } from "#core/state.ts";

import { createFocus } from "./focus.ts";
import {
  ACTION_TOAST_DURATION,
  closeCovering,
  createOverlays,
} from "./overlay.ts";

const two: State = {
  version: 1,
  profiles: [newProfile("a", "Default"), newProfile("b", "Profile 2")],
  selectedProfileId: "a",
};

/**
 * Overlays over the real focus, in a focused window whose web contents
 * record each focus and report it as gained, and a fake overlay view.
 */
const setup = () => {
  /** What happened, in order: the view's changes, focus and the shell told. */
  const events: string[] = [];
  const present = new Set<string>(["shell", "front"]);
  let destroy: (() => void) | undefined;
  let bounds = { x: 0, y: 0, width: 100, height: 50 };

  const focus = createFocus({
    ownWindow: () => ({ isFocused: () => false, isVisible: () => false }),
    window: {
      isDestroyed: () => false,
      isFocused: () => true,
      isVisible: () => true,
      on: () => false,
    },
    focusWhileInactive: false,
    overlayCoversPages: () => false,
    resolve: (target) => {
      if (target.kind === "overlay") {
        // oxlint-disable-next-line no-use-before-define -- resolved when focus moves
        return overlays.focuser();
      }

      return present.has(target.kind)
        ? () => {
            events.push(`focus ${target.kind}`);
            focus.noteFocused(target);
          }
        : undefined;
    },
  });

  const overlays = createOverlays({
    focus,
    initial: two,
    bounds: () => bounds,
    log: recordInto(events, {}, "log "),
  });

  overlays.onChange(() => {
    const current = overlays.current();

    events.push(
      `shell told ${current?.kind === "open-app" ? current.profileId : (current?.kind ?? "closed")}`
    );
  });

  const adopt = () => {
    overlays.adopt({
      webContentsId: 3,
      setBounds: (rectangle) => events.push(`bounds ${rectangle.width}`),
      show: () => events.push("show"),
      hide: () => events.push("hide"),
      focus: () => {
        events.push("focus overlay");
        focus.noteFocused({ kind: "overlay" });
      },
      onFocus: () => false,
      onKey: () => false,
      moveUnder: () => false,
      moveOver: () => false,
      onGone: (listener) => {
        destroy = listener;
      },
      close: () => false,
    });
  };

  adopt();
  events.length = 0;

  return {
    overlays,
    focus,
    events,
    present,
    adopt,
    destroy: () => destroy?.(),
    resize: (next: typeof bounds) => {
      bounds = next;
    },
  };
};

const openAppA = { kind: "open-app", profileId: "a" } as const;
const openAppB = { kind: "open-app", profileId: "b" } as const;

describe(createOverlays, () => {
  it("shows and focuses the view before the shell hears, and hides it and gives focus back on close", () => {
    const { overlays, focus, events } = setup();

    focus.noteFocused({ kind: "front" });
    overlays.open(openAppA);
    overlays.close();

    expect(events).toStrictEqual([
      "bounds 100",
      "show",
      "focus overlay",
      "shell told a",
      "hide",
      "shell told closed",
      "focus front",
    ]);
    expect(overlays.current()).toBeUndefined();
  });

  it("gives where its view sits as the window is now while one is open, and nothing once closed or its document is gone", () => {
    const { overlays, resize, destroy } = setup();
    const toast = { kind: "toast", message: "message-sent" } as const;
    const closed = overlays.viewBounds();

    overlays.open(toast);
    resize({ x: 10, y: 20, width: 30, height: 40 });
    const open = overlays.viewBounds();

    overlays.close();
    const afterClose = overlays.viewBounds();

    overlays.open(toast);
    destroy();

    expect([closed, open, afterClose, overlays.viewBounds()]).toStrictEqual([
      undefined,
      { x: 10, y: 20, width: 30, height: 40 },
      undefined,
      undefined,
    ]);
  });

  it("gives no focus back on close once a tab's own window has taken it", () => {
    const { overlays, focus, events } = setup();

    focus.noteFocused({ kind: "front" });
    overlays.open(openAppA);
    focus.noteFocused({ kind: "window", key: { profileId: "a", tabId: "t" } });
    overlays.close();

    expect(events.at(-1)).toBe("shell told closed");
    expect(focus.focused()?.kind).toBe("window");
  });

  it("shows a toast without taking focus, and gives none back when it closes by itself", () => {
    vi.useFakeTimers();

    const { overlays, focus, events } = setup();

    focus.noteFocused({ kind: "front" });
    overlays.open({ kind: "toast", message: "no-room" });
    vi.advanceTimersByTime(TOAST_DURATION);

    expect(events).toStrictEqual([
      "bounds 100",
      "show",
      "shell told toast",
      "hide",
      "shell told closed",
    ]);
    vi.useRealTimers();
  });

  it("shows a toast once however often it is opened while it shows, as a burst of refused links opens it, closing at its first time", () => {
    vi.useFakeTimers();

    const { overlays, events } = setup();

    for (let link = 0; link < 10; link += 1) {
      overlays.open({ kind: "toast", message: "link-refused" });
      vi.advanceTimersByTime(TOAST_DURATION / 20);
    }

    vi.advanceTimersByTime(TOAST_DURATION / 2);

    expect(events).toStrictEqual([
      "bounds 100",
      "show",
      "shell told toast",
      "hide",
      "shell told closed",
    ]);
    vi.useRealTimers();
  });

  it.each(["email-links-pro", "message-sent"] as const)(
    "keeps a toast with a button (%s) past a plain one's time, closing it at its own",
    (message) => {
      vi.useFakeTimers();

      const { overlays, focus } = setup();
      const shown = () => overlays.current()?.kind;

      focus.noteFocused({ kind: "front" });
      overlays.open({ kind: "toast", message });
      vi.advanceTimersByTime(TOAST_DURATION);

      const atPlainEnd = shown();

      vi.advanceTimersByTime(ACTION_TOAST_DURATION - TOAST_DURATION);

      expect([atPlainEnd, shown()]).toStrictEqual(["toast", undefined]);
      vi.useRealTimers();
    }
  );

  it("shows where a dragged tab would land without taking focus from the page, and gives none back when it closes", () => {
    const { overlays, focus, events } = setup();

    focus.noteFocused({ kind: "front" });
    overlays.open({
      kind: "drop",
      zone: { x: 0, y: 0, width: 50, height: 100 },
      along: "pane",
      fits: true,
    });
    overlays.close();

    expect(events).toStrictEqual([
      "bounds 100",
      "show",
      "shell told drop",
      "hide",
      "shell told closed",
    ]);
  });

  it("gives back the focus a card took when a toast replaces it", () => {
    const { overlays, focus, events } = setup();

    focus.noteFocused({ kind: "front" });
    overlays.open(openAppA);
    events.length = 0;
    overlays.open({ kind: "toast", message: "no-room" });

    expect(events).toStrictEqual([
      "bounds 100",
      "show",
      "shell told toast",
      "focus front",
    ]);
  });

  it("replaces an open overlay with the next, and gives focus to the page, not the shell whose button opened it", () => {
    const { overlays, focus, events } = setup();

    focus.noteFocused({ kind: "shell" });
    overlays.open(openAppA);
    overlays.open(openAppB);
    events.length = 0;
    overlays.close();

    expect(events).toStrictEqual(["hide", "shell told closed", "focus front"]);
  });

  it("gives focus to the shell when there is no selected tab's view", () => {
    const { overlays, focus, events, present } = setup();

    focus.noteFocused({ kind: "front" });
    overlays.open(openAppA);
    present.delete("front");
    events.length = 0;
    overlays.close();

    expect(events.at(-1)).toBe("focus shell");
  });

  it("closes when another profile is selected, and stays through a change that leaves what is underneath", () => {
    const { overlays } = setup();
    const renamed = {
      ...two,
      profiles: [newProfile("a", "Work"), two.profiles[1]],
    } as State;

    overlays.open(openAppA);
    overlays.follow(renamed);

    expect(overlays.current()).toStrictEqual(openAppA);

    overlays.follow(selectProfile(renamed, "b") as State);

    expect(overlays.current()).toBeUndefined();
  });

  it("does nothing on a close with nothing open, or on opening what is open", () => {
    const { overlays, events } = setup();

    overlays.close();
    overlays.open(openAppA);
    events.length = 0;
    overlays.open(openAppA);

    expect(events).toStrictEqual([]);
  });

  it("opens nothing before the shell has made its view, and closes when the view goes", () => {
    const { overlays, events, destroy, adopt } = setup();

    destroy();
    overlays.open(openAppA);

    expect(overlays.current()).toBeUndefined();
    expect(events).toStrictEqual([
      "log overlay-refused overlay=open-app reason=no-view",
    ]);

    adopt();
    overlays.open(openAppA);
    destroy();

    expect(overlays.current()).toBeUndefined();
    expect(events.at(-2)).toBe("shell told closed");
  });

  it("tells its followers of a view adopted after the shell reloads, opening nothing itself", () => {
    const { overlays, events, destroy, adopt } = setup();

    overlays.open({ kind: "toast", message: "no-room" });
    destroy();
    events.length = 0;
    adopt();

    expect(events).toStrictEqual(["shell told closed"]);
    expect(overlays.current()).toBeUndefined();
  });

  it("places the open view again when asked", () => {
    const { overlays, events, resize } = setup();

    overlays.relayout();
    overlays.open(openAppB);
    resize({ x: 0, y: 0, width: 50, height: 50 });
    overlays.relayout();

    expect(events.filter((event) => event.startsWith("bounds"))).toStrictEqual([
      "bounds 100",
      "bounds 50",
    ]);
  });
});

/** What closing leaves open over the page, and whether Downloads was told to close. */
const afterClosing = (open: Overlay | undefined) => {
  let current = open;
  let downloadsClosed = false;

  closeCovering(
    {
      current: () => current,
      close: () => {
        current = undefined;
      },
    },
    {
      setOpen: (next) => {
        downloadsClosed = !next;

        return Promise.resolve();
      },
    }
  );

  return { open: current?.kind, downloadsClosed };
};

describe(closeCovering, () => {
  it("closes a card over the page a reopened tab or a links tab's link goes under, the chosen-apps launcher included, and leaves a toast, the find bar and a question", () => {
    expect(
      (
        [
          { kind: "inbox" },
          { kind: "open-app", profileId: "a" },
          { kind: "titlebar-apps", profileId: "a", apps: ["drive"] },
          { kind: "saved-searches", profileId: "a" },
          { kind: "downloads" },
          { kind: "toast", message: "no-room" },
          { kind: "find", profileId: "a", tabId: "gmail" },
          { kind: "profile-question", profileIds: ["a", "b"] },
        ] satisfies Overlay[]
      ).map(afterClosing)
    ).toStrictEqual([
      { open: undefined, downloadsClosed: false },
      { open: undefined, downloadsClosed: false },
      { open: undefined, downloadsClosed: false },
      { open: undefined, downloadsClosed: false },
      { open: "downloads", downloadsClosed: true },
      { open: "toast", downloadsClosed: false },
      { open: "find", downloadsClosed: false },
      { open: "profile-question", downloadsClosed: false },
    ]);
  });
});
