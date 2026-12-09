import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { followPicks } from "./picks.ts";

/** Quick settings' menu with a tile, the picker's dialog, and a compose dialog's fields. */
const setUp = () => {
  const { document, window } = parseHTML(
    `<html><body>
      <div role="menu"><div role="menuitemradio" id="tile">Dark</div></div>
      <div role="dialog" id="picker"><input type="radio" id="radio"><div id="theme">Theme</div><button id="done">Done</button></div>
      <div role="dialog"><input id="to"><div contenteditable="true"><p id="typed">Hi</p></div></div>
      <p id="page">Gmail</p>
    </body></html>`
  );
  /** linkedom has no KeyboardEvent, so each carries the key the listener reads. */
  class Key extends window.Event {
    key: string;

    constructor(type: string, key: string) {
      super(type, { bubbles: true });
      this.key = key;
    }
  }
  const reads: string[] = [];
  const frames: (() => void)[] = [];
  const started = Date.now();

  followPicks(
    document,
    (full) => {
      reads.push(`${Date.now() - started}${full ? " full" : ""}`);
    },
    (draw) => {
      frames.push(draw);
    }
  );

  const at = (id: string) => document.querySelector(`#${id}`) as Element;

  return {
    reads,
    /** Draws the next frame, as the page would after the event. */
    drawFrame: () => {
      for (const draw of frames.splice(0)) {
        draw();
      }
    },
    key: (id: string, key: string, type = "keydown") => {
      at(id).dispatchEvent(new Key(type, key));
    },
    remove: (id: string) => {
      at(id).remove();
    },
    press: (id: string) => {
      at(id).dispatchEvent(new window.Event("pointerup", { bubbles: true }));
    },
  };
};

/** Every 100 ms to 1,500 ms, the reads at 500 ms and 1,500 ms full. */
const EVERY_100_MS = Array.from({ length: 15 }, (_, index) => {
  const ms = (index + 1) * 100;

  return ms === 500 || ms === 1500 ? `${ms} full` : `${ms}`;
});

describe(followPicks, () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["Enter on quick settings' tile", "tile", "Enter"],
    ["Space on quick settings' tile", "tile", " "],
    ["Enter on a radio in the picker", "radio", "Enter"],
    ["Enter in the picker's dialog", "theme", "Enter"],
  ])(
    "reads %s at the next frame, then every 100 ms until 1,500 ms",
    (_name, id, key) => {
      const { reads, drawFrame, key: down } = setUp();

      down(id, key);
      drawFrame();
      vi.advanceTimersByTime(5000);

      expect(reads).toStrictEqual(["0 full", ...EVERY_100_MS]);
    }
  );

  it("reads Enter on a button whose press closes its dialog before the key comes up", () => {
    const { reads, drawFrame, key, remove } = setUp();

    key("done", "Enter");
    remove("picker");
    key("page", "Enter", "keyup");
    drawFrame();
    vi.advanceTimersByTime(5000);

    expect(reads).toStrictEqual(["0 full", ...EVERY_100_MS]);
  });

  it("reads a press the same", () => {
    const { reads, drawFrame, press } = setUp();

    press("page");
    drawFrame();
    vi.advanceTimersByTime(5000);

    expect(reads).toStrictEqual(["0 full", ...EVERY_100_MS]);
  });

  it.each([
    ["typing Enter in compose's editor", "typed", "Enter"],
    ["typing a space in compose's To field", "to", " "],
    ["Enter outside a menu or dialog", "page", "Enter"],
    ["another key on quick settings' tile", "tile", "ArrowDown"],
  ])("reads nothing for %s", (_name, id, typed) => {
    const { reads, drawFrame, key } = setUp();

    key(id, typed);
    key(id, typed, "keyup");
    drawFrame();
    vi.advanceTimersByTime(5000);

    expect(reads).toStrictEqual([]);
  });

  it("starts over at the next pick, reading one frame for presses within it", () => {
    const { reads, drawFrame, press, key } = setUp();

    press("page");
    vi.advanceTimersByTime(250);
    key("tile", "Enter");
    drawFrame();
    vi.advanceTimersByTime(5000);

    expect(reads).toStrictEqual([
      "100",
      "200",
      "250 full",
      ...EVERY_100_MS.map((read) =>
        read.replace(/^\d+/u, (ms) => `${Number(ms) + 250}`)
      ),
    ]);
  });
});
