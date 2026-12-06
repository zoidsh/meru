import { pageHook } from "./hooks.ts";

/** Whether an event came from the person, which a test passes in. */
export type IsTrusted = (event: Event) => boolean;

const KEYS = ["keydown", "keypress", "keyup"] as const;

/** The Compose button, as the table selects it when the listeners are added. */
let button = "";

let trusted: IsTrusted = (event) => event.isTrusted;

const held = (event: MouseEvent | KeyboardEvent) =>
  event.shiftKey || event.ctrlKey || event.metaKey || event.altKey;

const composeButton = (target: EventTarget | null) =>
  target instanceof Element ? target.closest(button) : null;

const isEditable = (target: EventTarget | null) =>
  target instanceof Element &&
  (target.matches("input, textarea, select") ||
    (target as HTMLElement).isContentEditable);

/**
 * Gmail opens its compose pop-out, a window, for a Shift click on Compose.
 * The click is not trusted, so it passes the listeners.
 */
const shiftClick = (target: Element) => {
  target.dispatchEvent(
    new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      view: window,
      shiftKey: true,
    })
  );
};

const click = (event: MouseEvent) => {
  const found = composeButton(event.target);

  if (found && trusted(event) && !held(event)) {
    event.stopImmediatePropagation();

    // A double click's second click would open a second pop-out.
    if (event.detail <= 1) {
      shiftClick(found);
    }
  }
};

/**
 * Gmail docks a compose on `keydown` of Enter or Space on its focused
 * button, and acts on `keypress` for `c`, untrusted alike; its own Shift+C
 * opens the pop-out.
 */
const key = (event: KeyboardEvent) => {
  if (!trusted(event) || held(event)) {
    return;
  }

  const { target } = event;

  if (
    event.type === "keypress" &&
    event.key.toLowerCase() === "c" &&
    !event.isComposing &&
    !isEditable(target)
  ) {
    event.stopImmediatePropagation();

    // A held key would open a pop-out per repeat.
    if (event.repeat) {
      return;
    }

    target?.dispatchEvent(
      new KeyboardEvent("keypress", {
        key: "C",
        code: "KeyC",
        shiftKey: true,
        bubbles: true,
        cancelable: true,
        view: window,
      })
    );

    return;
  }

  const found =
    event.key === "Enter" || event.key === " " ? composeButton(target) : null;

  if (found) {
    // Gmail prevents these itself; Space would otherwise scroll the page.
    event.stopImmediatePropagation();
    event.preventDefault();

    if (event.type === "keydown" && !event.repeat) {
      shiftClick(found);
    }
  }
};

/**
 * Mail > Compose's ask: a Shift click on Compose, which needs no user
 * activation. Nothing without the button or its hook.
 */
export const composeWindow = () => {
  const hook = pageHook("composeButton");
  const found = hook && document.querySelector(hook.selectors.join(", "));

  if (found) {
    shiftClick(found);
  }
};

/**
 * Listens while the setting is on and the table has the Compose button's
 * hook; adding it twice adds it once.
 */
export const composeInWindow = (
  on: boolean,
  isTrusted: IsTrusted = (event) => event.isTrusted
) => {
  const hook = pageHook("composeButton");

  if (on && hook) {
    button = hook.selectors.join(", ");
    trusted = isTrusted;
    document.addEventListener("click", click, true);

    for (const type of KEYS) {
      document.addEventListener(type, key, true);
    }
  } else {
    document.removeEventListener("click", click, true);

    for (const type of KEYS) {
      document.removeEventListener(type, key, true);
    }
  }
};
