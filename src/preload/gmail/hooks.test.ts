import { delay } from "es-toolkit";
import { parseHTML } from "linkedom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SentNotice } from "#contract/gmail-channels.ts";
import { pageHooks } from "#core/gmail-hooks.ts";

import { keepHooks, keptHooks, pageHook } from "./hooks.ts";
import { undoSent, watchSentNotice } from "./sent.ts";

const NOTICE = `<div class="vh"><span id="link_undo" role="link">Undo</span><span id="link_vsm" role="link">View message</span></div>`;

// Each test file loads this module afresh, so the first case sees a document
// that has had no setup yet.
describe(keptHooks, () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is empty before the document's setup, so a word to watch or to press Undo does nothing", async () => {
    const { document, window } = parseHTML(
      `<html><body><div id="bar">${NOTICE}</div></body></html>`
    );
    const told: SentNotice[] = [];
    const pressed: string[] = [];

    vi.stubGlobal("MutationObserver", window.MutationObserver);
    document
      .querySelector("#link_undo")
      ?.addEventListener("click", () => pressed.push("undo"));

    expect(keptHooks()).toStrictEqual([]);

    watchSentNotice(
      {
        root: document,
        isVisible: () => true,
        beforePaint: (check) => {
          check();
        },
        afterGone: (look) => {
          look();
        },
      },
      (notice) => told.push(notice)
    );
    document.querySelector("#bar")?.replaceChildren();
    await delay(0);

    expect(undoSent(document)).toBeFalsy();
    expect(told).toStrictEqual([]);
    expect(pressed).toStrictEqual([]);
  });

  it("is the table kept, whose hooks are found by name", () => {
    const table = pageHooks();

    keepHooks(table);

    expect(keptHooks()).toBe(table);
    expect(pageHook("sentUndo")?.name).toBe("sentUndo");
  });
});
