import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pageHooks } from "#core/gmail-hooks.ts";

import { composeInWindow, composeWindow } from "./compose.ts";
import { keepHooks } from "./hooks.ts";

interface Init {
  key?: string;
  code?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  repeat?: boolean;
  /** A click's count, 2 for a double click's second. */
  detail?: number;
}

/** What Gmail hears, from the person or from the listener. */
interface Heard {
  type: string;
  id: string;
  person: boolean;
  shift: boolean;
  key?: string;
  code?: string;
  prevented: boolean;
}

/**
 * Gmail's page with its Compose button and the fields a `c` may be typed
 * in, Gmail's own listeners standing in as one that records what it hears.
 */
const gmailPage = () => {
  const { window, document } = parseHTML(
    '<html><body><div gh="cm" role="button" tabindex="0" id="compose"><span id="label">Compose</span></div><div id="list"></div><input id="search"><textarea id="field"></textarea><select id="pick"></select><div contenteditable="true" id="editor"><span id="typed">Hi</span></div></body></html>'
  );

  /** linkedom has neither, so each carries what the listener reads. */
  class Sent extends window.Event {
    key: string;
    code: string;
    shiftKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    isComposing: boolean;
    repeat: boolean;
    detail: number;

    constructor(type: string, init: EventInit & Init = {}) {
      super(type, init);
      this.key = init.key ?? "";
      this.code = init.code ?? "";
      this.shiftKey = init.shiftKey ?? false;
      this.ctrlKey = init.ctrlKey ?? false;
      this.metaKey = init.metaKey ?? false;
      this.altKey = init.altKey ?? false;
      this.isComposing = init.isComposing ?? false;
      this.repeat = init.repeat ?? false;
      // A person's single click counts 1; one a script sends, 0.
      this.detail = init.detail ?? 0;
    }
  }

  vi.stubGlobal("document", document);
  vi.stubGlobal("window", window);
  vi.stubGlobal("Element", window.Element);
  vi.stubGlobal("MouseEvent", Sent);
  vi.stubGlobal("KeyboardEvent", Sent);

  // linkedom answers no element editable, so the editor's are set as a
  // browser reports them, its text inheriting it.
  for (const id of ["editor", "typed"]) {
    Object.defineProperty(
      document.querySelector(`#${id}`),
      "isContentEditable",
      {
        value: true,
      }
    );
  }

  const people = new WeakSet<Event>();
  const heard: Heard[] = [];
  let listening = false;

  /**
   * In a browser the preload's capture-phase listeners run before any of
   * Gmail's bubbling ones. linkedom has no capture phase and calls a node's
   * listeners in the order they were added, so Gmail's are added on the
   * person's first act, after the test has turned the feature on.
   */
  const gmailListens = () => {
    listening = true;

    for (const type of ["click", "keydown", "keypress", "keyup"]) {
      document.addEventListener(type, (each) => {
        const event = each as Sent;

        heard.push({
          type,
          id: (event.target as Element).id,
          person: people.has(event),
          shift: event.shiftKey,
          ...(type === "click" ? {} : { key: event.key, code: event.code }),
          prevented: event.defaultPrevented,
        });
      });
    }
  };

  /** What the person does, on the element of `id`. */
  const act = (type: string, id: string, init: Init = {}) => {
    if (!listening) {
      gmailListens();
    }

    const event = new Sent(type, {
      bubbles: true,
      cancelable: true,
      ...(type === "click" ? { detail: 1 } : {}),
      ...init,
    });

    people.add(event);
    document.querySelector(`#${id}`)?.dispatchEvent(event);

    return event;
  };

  /** A press of `key` on the element of `id`, its three events. */
  const press = (id: string, init: Init) =>
    ["keydown", "keypress", "keyup"].map((type) => act(type, id, init));

  return {
    document,
    heard,
    act,
    press,
    gmailListens,
    isPerson: (event: Event) => people.has(event),
  };
};

const SHIFT_CLICK = {
  type: "click",
  id: "compose",
  person: false,
  shift: true,
  prevented: false,
};

const shiftC = (id: string) => ({
  type: "keypress",
  id,
  person: false,
  shift: true,
  key: "C",
  code: "KeyC",
  prevented: false,
});

describe(composeInWindow, () => {
  beforeEach(() => {
    keepHooks(pageHooks());
  });

  afterEach(() => {
    composeInWindow(false);
    vi.unstubAllGlobals();
  });

  it("stops a person's plain click on Compose, or on its label, before Gmail hears it and sends a Shift click to the button, once however often it is turned on", () => {
    const page = gmailPage();

    composeInWindow(true, page.isPerson);
    composeInWindow(true, page.isPerson);
    page.act("click", "compose");
    page.act("click", "label");

    expect(page.heard).toStrictEqual([SHIFT_CLICK, SHIFT_CLICK]);
  });

  it.each(["shiftKey", "ctrlKey", "metaKey", "altKey"] as const)(
    "leaves a click on Compose with %s held to Gmail",
    (held) => {
      const page = gmailPage();

      composeInWindow(true, page.isPerson);
      page.act("click", "compose", { [held]: true });

      expect(page.heard).toStrictEqual([
        {
          type: "click",
          id: "compose",
          person: true,
          shift: held === "shiftKey",
          prevented: false,
        },
      ]);
    }
  );

  it("leaves an untrusted click and a click elsewhere alone, so it never loops", () => {
    const page = gmailPage();

    composeInWindow(true, () => false);
    page.act("click", "compose");
    composeInWindow(true, page.isPerson);
    page.act("click", "list");

    expect(
      page.heard.map(({ id, person, shift }) => [id, person, shift])
    ).toStrictEqual([
      ["compose", true, false],
      ["list", true, false],
    ]);
  });

  it.each(["Enter", " "])(
    "stops all three events of %j on the focused Compose button, preventing them, and sends one Shift click on its keydown",
    (key) => {
      const page = gmailPage();

      composeInWindow(true, page.isPerson);

      const events = page.press("compose", { key });

      expect([
        page.heard,
        events.map((event) => event.defaultPrevented),
      ]).toStrictEqual([[SHIFT_CLICK], [true, true, true]]);
    }
  );

  it("leaves Enter and Space to Gmail with a modifier held, untrusted, or on anything but Compose", () => {
    const page = gmailPage();

    composeInWindow(true, page.isPerson);
    page.press("compose", { key: "Enter", shiftKey: true });
    page.press("compose", { key: " ", metaKey: true });
    page.press("list", { key: "Enter" });
    composeInWindow(true, () => false);
    page.press("compose", { key: " " });

    expect(
      page.heard.filter(({ type }) => type === "keydown").map(({ id }) => id)
    ).toStrictEqual(["compose", "compose", "list", "compose"]);
    expect(page.heard.some(({ type }) => type === "click")).toBeFalsy();
    expect(page.heard.some(({ prevented }) => prevented)).toBeFalsy();
  });

  it("sends Gmail Shift+C in place of a person's c, Caps Lock's C included, on the same target", () => {
    const page = gmailPage();

    composeInWindow(true, page.isPerson);
    page.act("keypress", "list", { key: "c", code: "KeyC" });
    page.act("keypress", "compose", { key: "C", code: "KeyC" });

    expect(page.heard).toStrictEqual([shiftC("list"), shiftC("compose")]);
  });

  it.each(["search", "field", "pick", "editor", "typed"])(
    "types a c in %s",
    (id) => {
      const page = gmailPage();

      composeInWindow(true, page.isPerson);
      page.act("keypress", id, { key: "c", code: "KeyC" });

      expect(page.heard).toStrictEqual([
        {
          type: "keypress",
          id,
          person: true,
          shift: false,
          key: "c",
          code: "KeyC",
          prevented: false,
        },
      ]);
    }
  );

  it.each([
    ["during IME composition", { isComposing: true }],
    ["with Control held", { ctrlKey: true }],
    ["with Command held", { metaKey: true }],
    ["with Alt held", { altKey: true }],
    ["as Gmail's own Shift+C", { key: "C", shiftKey: true }],
  ])("leaves a c %s to Gmail", (_name, init: Init) => {
    const page = gmailPage();

    composeInWindow(true, page.isPerson);
    page.act("keypress", "list", { key: "c", code: "KeyC", ...init });

    expect(page.heard.map(({ person }) => person)).toStrictEqual([true]);
  });

  it("leaves an untrusted c, and the c's keydown and keyup, to Gmail", () => {
    const page = gmailPage();

    composeInWindow(true, page.isPerson);
    page.act("keydown", "list", { key: "c" });
    page.act("keyup", "list", { key: "c" });
    composeInWindow(true, () => false);
    page.act("keypress", "list", { key: "c" });

    expect(page.heard.map(({ type, person }) => [type, person])).toStrictEqual([
      ["keydown", true],
      ["keyup", true],
      ["keypress", true],
    ]);
  });

  it("sends one Shift click for a double click on Compose, its second click stopped", () => {
    const page = gmailPage();

    composeInWindow(true, page.isPerson);
    page.act("click", "compose", { detail: 1 });
    page.act("click", "compose", { detail: 2 });

    expect(page.heard).toStrictEqual([SHIFT_CLICK]);
  });

  it.each(["Enter", " "])(
    "sends one Shift click for %j held on Compose, its repeats stopped and prevented",
    (key) => {
      const page = gmailPage();

      composeInWindow(true, page.isPerson);

      const first = page.act("keydown", "compose", { key });
      const repeats = [1, 2].map(() =>
        page.act("keydown", "compose", { key, repeat: true })
      );

      expect([
        page.heard,
        [first, ...repeats].map((event) => event.defaultPrevented),
      ]).toStrictEqual([[SHIFT_CLICK], [true, true, true]]);
    }
  );

  it("sends one Shift+C for a held c, its repeats stopped", () => {
    const page = gmailPage();

    composeInWindow(true, page.isPerson);
    page.act("keypress", "list", { key: "c", code: "KeyC" });
    page.act("keypress", "list", { key: "c", code: "KeyC", repeat: true });
    page.act("keypress", "list", { key: "c", code: "KeyC", repeat: true });

    expect(page.heard).toStrictEqual([shiftC("list")]);
  });

  it("trusts what the event says by default", () => {
    const page = gmailPage();

    composeInWindow(true);
    page.act("click", "compose");

    const event = new window.Event("click", { bubbles: true });

    Object.defineProperty(event, "isTrusted", { value: true });
    Object.defineProperty(event, "detail", { value: 1 });
    page.document.querySelector("#compose")?.dispatchEvent(event);

    expect(
      page.heard.map(({ person, shift }) => [person, shift])
    ).toStrictEqual([
      [true, false],
      [false, true],
    ]);
  });

  it("leaves everything to Gmail once off, and with no hook for the button in the table", () => {
    const page = gmailPage();

    composeInWindow(true, page.isPerson);
    composeInWindow(false, page.isPerson);
    page.act("click", "compose");
    page.press("compose", { key: "Enter" });
    page.act("keypress", "list", { key: "c" });
    keepHooks([]);
    composeInWindow(true, page.isPerson);
    page.act("click", "compose");

    expect(page.heard.every(({ person }) => person)).toBeTruthy();
    expect(page.heard).toHaveLength(6);
  });
});

describe(composeWindow, () => {
  beforeEach(() => {
    keepHooks(pageHooks());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends a Shift click to Compose, which Gmail opens its pop-out for, with the setting's listeners off", () => {
    const page = gmailPage();

    page.gmailListens();
    composeWindow();

    expect(page.heard).toStrictEqual([SHIFT_CLICK]);
  });

  it("does nothing in a page with no Compose button, or with no hook for it in the table", () => {
    const page = gmailPage();

    page.gmailListens();
    page.document.querySelector('[gh="cm"]')?.remove();
    composeWindow();

    const unhooked = gmailPage();

    unhooked.gmailListens();
    keepHooks([]);
    composeWindow();

    expect([page.heard, unhooked.heard]).toStrictEqual([[], []]);
  });
});
