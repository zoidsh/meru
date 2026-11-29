import { findHook, guardedSelector } from "#core/gmail-hooks.ts";

const hook = findHook("replyRow");

const LINKS = hook.anchors
  .map((anchor) => guardedSelector(hook, anchor))
  .join(", ");

/**
 * Gmail opens a reply in its compose docked at the bottom of the page, rather
 * than inline, when its link is clicked with Shift, so a person's plain click
 * is stopped before Gmail hears it and sent again with Shift. The click sent
 * again is not trusted, so it passes, as does one with a modifier held.
 */
const dock = (event: MouseEvent) => {
  const link =
    event.target instanceof Element ? event.target.closest(LINKS) : null;

  if (
    link &&
    event.isTrusted &&
    !(event.shiftKey || event.ctrlKey || event.metaKey || event.altKey)
  ) {
    event.stopImmediatePropagation();
    link.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        view: window,
        shiftKey: true,
      })
    );
  }
};

/** Listens while the setting is on; adding it twice adds it once. */
export const dockReplies = (on: boolean) => {
  if (on) {
    document.addEventListener("click", dock, true);
  } else {
    document.removeEventListener("click", dock, true);
  }
};
