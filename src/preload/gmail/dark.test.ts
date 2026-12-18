import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";

import { gmailTheme } from "#core/gmail-dark.ts";
import { findHook, guardedSelector, pageHooks } from "#core/gmail-hooks.ts";
import {
  AUTO_DARK_ROOT,
  AUTO_DARK_TAB,
  FEATURE_RULES,
  featureStylesheet,
  popOutAutoDarkStylesheet,
} from "#core/gmail-stylesheets.ts";
import { insertedFeatures } from "#core/gmail-views.ts";
import type { GmailFeatures, HookName } from "#core/gmail-views.ts";

import { checkHealth } from "./health.ts";

/** Gmail's menu, quick settings among its kind, and a dialog. */
const POPUPS = `<div role="menu" class="J-M">
    <div class="J-N J-N-JT"><div class="J-N-Jz">Item<div class="J-N-JX"></div></div></div>
    <div class="asd">More</div><div class="J-Kh"></div>
    <div class="VO">Quick settings</div><div class="a21">Apps</div><div class="Q2">Default</div><div class="ST">Show</div>
    <div class="OG">Density</div><div class="Q5"><div>Inbox type</div></div>
    <button class="Tj">See all</button><button class="OD">Customise</button>
  </div>
  <div role="alertdialog"><h2 class="uW2Fw-bHp">New label</h2><label>Name</label><input><span class="mUIrbf-anl">Create</span>
    <div class="uW2Fw-bHg"><button class="mUIrbf-I" data-mdc-dialog-action="cancel"><span class="mUIrbf-anl">Cancel</span></button><button class="mUIrbf-I" data-mdc-dialog-action="ok" disabled><span class="mUIrbf-anl">Create</span></button></div></div>`;

/**
 * Gmail's surfaces cut to the classes and roles the dark theme takes: a
 * thread in its pane with an inline reply, a docked compose, a menu and a
 * dialog. `mail` is what a body and the drafts hold.
 */
const gmail = (mail: string, pane = "nH a98 iY", docked = "AD") => `
  <div role="main"><div gh="tl"><div role="checkbox" aria-checked="false"><span class="aXw T-KT"></span></div></div><div class="${pane}">
    <h2 class="hP" data-legacy-thread-id="t1">Subject</h2>
    <div class="lnBNA">By Gemini <a class="R6DxZc">Learn more</a></div>
    <div role="list"><div role="listitem"><div data-message-id="m1">
      <span class="gD">Sender</span><table><tr><td class="ady"><div class="ajy" role="button"><img class="ajz"></div></td><td class="gH"><div class="zd" role="checkbox" aria-checked="false"><span class="T-KT"></span></div><div class="zd" role="checkbox" aria-checked="true"><span class="T-KT byM"></span></div></td></tr></table><span class="go">address</span><span class="g3">date</span><div class="iA g6"><span>snippet</span></div>
      <span class="hb"><span class="g2">to</span></span>
      <div class="gs"><div><div class="ii gt"><div class="a3s">${mail}</div></div>
        <div class="hq gt"><span class="aVW">One attachment</span><span class="mUIrbf-anl">Add to Drive</span>
          <div class="aQH"><span class="aZo"><a class="aQy" role="link"><div><div class="aSG"></div><div class="aSI"></div><div class="aVY aZn"><div class="aZm"></div></div><div class="aSH"><div class="aYy"><div class="aYz"><div class="a12"><div class="aQA"><span class="aV3">file.pdf</span></div><div class="aYp"><span>12 KB</span></div></div></div></div></div></div></a></span></div>
        </div>
      </div></div>
    </div></div></div>
    <div class="btDi4d"><span class="ams" role="link">Reply</span><svg class="aoH"></svg></div>
    <div class="btDi4d"><div class="nr wR"></div><div class="aC2"></div>
      <div data-compose-id="r1"><table><tr><td class="I5">
        <table class="IG"><tr><td><div class="J-JN-M-I Un"><img class="mL"></div><span class="oL aDm">To</span><span class="Sz SB"></span></td></tr></table>
        <div class="qz aiL"><table><tr><td class="Ap"><div g_editable="true" contenteditable="true">${mail}</div></td></tr></table><div class="et"><div class="ajR" role="button"><img class="ajT"></div></div></div>
        <div class="aX"><div class="J-Z" role="toolbar"><div class="J-Z-M-I-Jm" role="option">Sans Serif</div><div class="aaA"></div><div class="J-Z-M-I-JG"></div></div></div><div class="Bswxkd"><button><svg class="aoH"></svg></button><button disabled><svg class="aoH"></svg></button></div>
      </td></tr></table><div class="aDj ahe"><table><tr class="btC"><td><div class="aaA"></div><div class="og"></div><div class="J-JN-M-I-JG"></div></td></tr></table><div class="aC3"></div></div></div>
    </div>
  </div></div>
  <div class="${docked}"><div role="dialog">
    <div class="l m"><h2 class="a3E"><div class="a3I">New Message</div><span>×</span></h2></div>
    <div class="aaZ"><div data-compose-id="c1">
      <div class="aGb"><label class="gO">To</label><span class="aB">Cc</span><input class="agP"><input class="aoT"></div>
      <div class="az2"><div class="J-JN-M-I-Jm"><span>From</span></div><div class="J-JN-M-I-JG"></div></div>
      <div class="qz"><table><tr><td class="Ap"><div g_editable="true" contenteditable="true">${mail}</div></td></tr></table><div class="et"><div class="ajR" role="button"><img class="ajT"></div></div></div>
      <div class="aX"><div class="J-Z" role="toolbar"><div class="J-Z-M-I-Jm" role="option">Sans Serif</div><div class="aaA"></div><div class="J-Z-M-I-JG"></div></div></div><div class="Bswxkd"><button><svg class="aoH"></svg></button><button disabled><svg class="aoH"></svg></button></div>
      <div class="aDj"><table><tr class="btC"><td><div class="aaA"></div><div class="og"></div><div class="J-JN-M-I-JG"></div></td></tr></table></div>
      <div class="aoD"></div><svg class="aoH"></svg>
    </div></div>
  </div></div>
  ${POPUPS}`;

/** A sender's mail written in Gmail's own classes and roles, as anyone can. */
const MIMIC = gmail("").replaceAll(
  /data-[a-z-]+="[^"]*"|g_editable="true"|contenteditable="true"/gu,
  ""
);

const page = (html: string, hash = "#inbox/t1") => {
  const { document } = parseHTML(`<html><body>${html}</body></html>`);

  return {
    root: document as unknown as ParentNode,
    document,
    hash,
    isVisible: () => true,
    hooks: pageHooks(),
  };
};

const select = (root: ParentNode, selector: string) => [
  ...root.querySelectorAll(selector),
];

const DARK_RULES = FEATURE_RULES.extendDarkTheme;

const DARK_HOOKS = [...new Set(DARK_RULES.map(({ hook }) => hook))];

/** What each rule of the dark theme's stylesheet styles, a pseudo-element by its own element. */
const RULES = featureStylesheet("extendDarkTheme")
  .split("\n")
  .map((rule) =>
    rule.slice(0, rule.lastIndexOf(" { ")).replace(/::[a-z-]+$/u, "")
  );

const CARDS = DARK_RULES.flatMap(({ hook, only }) =>
  findHook(hook).scope === "card"
    ? (only ?? findHook(hook).anchors).map((anchor) =>
        guardedSelector(findHook(hook), anchor)
      )
    : []
);

/** The declarations of each dark rule whose hook is of `scope`. */
const scoped = (scope: string) =>
  DARK_RULES.filter(({ hook }) => findHook(hook).scope === scope).map(
    ({ declarations }) => declarations
  );

/**
 * What ink may set with no test of what it holds: the colour a card sets
 * back, and a border, which reaches nothing it holds.
 */
const INK = new Set(["color", "border-color"]);

/** What a popup may set: its own surface and the colour its text inherits. */
const POPUP = new Set(["background-color", "color"]);

/** An anchor whose subject is an image or an icon, which holds no mail. */
const holdsNothing = (anchor: string) =>
  /^(?:img|svg)(?![\w-])/u.test(anchor.split(/[\s>+~]+/u).at(-1) ?? "");

const properties = (declarations: string) =>
  declarations
    .split(";")
    .map((declaration) => declaration.split(":")[0]?.trim() ?? "")
    .filter(Boolean);

/** The nearest of an element's ancestors a dark rule styles. */
const nearestStyled = (element: Element) => {
  let nearest = element.parentElement;

  while (nearest && !RULES.some((selector) => nearest?.matches(selector))) {
    nearest = nearest.parentElement;
  }

  return nearest;
};

/** What a body or a draft's editor holds, which no rule may style. */
const isMail = (element: Element) =>
  element.closest(".a3s, [contenteditable]") !== null;

describe(gmailTheme, () => {
  it("is dark on Gmail's Dark page, and light on its Default one", () => {
    expect(gmailTheme("rgb(17, 17, 17)")).toBe("dark");
    expect(gmailTheme("rgb(248, 250, 253)")).toBe("light");
  });

  it("is light on a page with no opaque colour, as a photo theme's", () => {
    expect(gmailTheme("rgba(0, 0, 0, 0)")).toBe("light");
    expect(gmailTheme("rgba(17, 17, 17, 0.5)")).toBe("light");
    expect(gmailTheme("rgba(17, 17, 17, 1)")).toBe("dark");
  });

  it("is unreadable in a form it does not read", () => {
    expect(gmailTheme("color(srgb 0 0 0)")).toBe("unreadable");
    expect(gmailTheme("oklch(0.2 0 0)")).toBe("unreadable");
    expect(gmailTheme("")).toBe("unreadable");
  });

  it("draws the line between dark and mid grey", () => {
    expect(gmailTheme("rgb(60, 60, 60)")).toBe("dark");
    expect(gmailTheme("rgb(128, 128, 128)")).toBe("light");
  });
});

const switches = (extendDarkTheme: boolean): GmailFeatures => ({
  hideInboxFooter: false,
  hidePromoBanner: true,
  hideUpgradeButton: false,
  hideOutOfOfficeBanner: false,
  reverseConversation: true,
  moveAttachmentsToTop: false,
  showTrimmedContent: true,
  extendDarkTheme,
  showSenderIcons: false,
  loadClippedMessages: false,
  replyForwardInPopOut: false,
  openComposeInNewWindow: false,
});

describe(insertedFeatures, () => {
  it("inserts the dark theme only while it is on and Gmail is Dark", () => {
    const whole = { dark: true, cardsBroken: false };

    expect(insertedFeatures(switches(true), whole)).toStrictEqual(
      switches(true)
    );
    expect(
      insertedFeatures(switches(true), { ...whole, dark: false })
    ).toStrictEqual(switches(false));
    expect(insertedFeatures(switches(false), whole)).toStrictEqual(
      switches(false)
    );
  });

  it("inserts no dark theme while a body or the editor is outside its card", () => {
    expect(
      insertedFeatures(switches(true), { dark: true, cardsBroken: true })
    ).toStrictEqual(switches(false));
  });
});

describe("the dark theme's rules", () => {
  it("take every part they name where Gmail draws it", () => {
    const { root } = page(gmail(""));

    for (const name of DARK_HOOKS) {
      const hook = findHook(name);

      expect(
        hook.anchors.filter(
          (anchor) => select(root, guardedSelector(hook, anchor)).length === 0
        )
      ).toStrictEqual([]);
    }
  });

  it("style nothing in a body or a draft, even mail written in Gmail's own classes", () => {
    const { root } = page(gmail(MIMIC));

    expect(select(root, ".a3s .iY")).not.toHaveLength(0);

    expect(
      RULES.filter((selector) => select(root, selector).some(isMail))
    ).toStrictEqual([]);
  });

  it("give every body and draft a card of Gmail's own colours as the nearest part they style", () => {
    const { root } = page(gmail(MIMIC));
    const held = [
      ...select(root, ".a3s"),
      ...select(root, "[contenteditable]"),
    ].filter((element) => !isMail(element.parentElement as Element));

    expect(held).toHaveLength(3);

    expect(
      held.filter(
        (element) =>
          !CARDS.some((card) => nearestStyled(element)?.matches(card))
      )
    ).toStrictEqual([]);
  });

  it("set only what a card sets back where they never test what they hold, unless on an image or an icon", () => {
    const ink = DARK_RULES.filter(({ hook }) => findHook(hook).scope === "ink");

    expect(ink).not.toHaveLength(0);
    expect(
      ink.filter(
        ({ hook, only, declarations }) =>
          !properties(declarations).every((property) => INK.has(property)) &&
          !(only ?? findHook(hook).anchors).every(holdsNothing)
      )
    ).toStrictEqual([]);
  });

  it("tell an image or an icon by the subject of its anchor alone", () => {
    expect(
      [
        ".iY svg.aoH",
        "svg .aoH",
        "img",
        ".a > img:hover",
        "svg-like",
        ".x svg span",
      ].map(holdsNothing)
    ).toStrictEqual([true, false, true, true, false, false]);
  });

  it("set only a popup's surface and colour on a menu, a dialog and their text", () => {
    expect(scoped("popup")).not.toHaveLength(0);
    expect(
      scoped("popup")
        .flatMap(properties)
        .filter((property) => !POPUP.has(property))
    ).toStrictEqual([]);
  });

  it("opt a card in to auto dark on the shade that lands on Gmail's surface, with Gmail's own text colour, clearing only Meru's own clipped frame in it, and give a surface, which may hold mail, colours alone", () => {
    expect(scoped("card")).not.toHaveLength(0);
    expect(
      DARK_RULES.filter(
        ({ hook, target }) => findHook(hook).scope === "card" && target
      ).map(({ target, declarations }) => [
        target?.("CARD", "").replace(/"[^"]*"/u, '"…"'),
        declarations,
      ])
    ).toStrictEqual([
      ['CARD > iframe[name^="…"]', "background-color: transparent !important;"],
    ]);
    expect(
      DARK_RULES.filter(
        ({ hook, target }) => findHook(hook).scope === "card" && !target
      ).filter(
        ({ declarations }) =>
          !declarations.includes("color-scheme: light !important") ||
          !declarations.includes("background-color: rgb(230, 230, 230)") ||
          !declarations.includes(" color: rgb(34, 34, 34)")
      )
    ).toStrictEqual([]);
    expect(
      scoped("surface")
        .flatMap(properties)
        .filter((property) => !["background-color", "color"].includes(property))
    ).toStrictEqual([]);
  });
});

/** Where a menu or dialog is a sender's or a writer's, not Gmail's. */
const POPUP_REFUSED: Record<string, (popup: string) => string> = {
  "in a message, outside its body": (popup) =>
    `<div data-message-id="m"><div class="gs">${popup}</div></div>`,
  "in a body": (popup) =>
    `<div data-message-id="m"><div class="a3s">${popup}</div></div>`,
  "in a draft": (popup) =>
    `<div data-compose-id="c"><div contenteditable="true">${popup}</div></div>`,
};

const popups: [HookName, string][] = [
  ["darkMenu", "menu"],
  ["darkDialog", "alertdialog"],
];

/** What a hook's guarded anchors select in `html`. */
const taken = (name: HookName, html: string) => {
  const hook = findHook(name);
  const { root } = page(html);

  return hook.anchors.flatMap((anchor) =>
    select(root, guardedSelector(hook, anchor))
  );
};

describe("the reply bar's edge", () => {
  it("takes the bar while it holds Reply and Forward alone, never while it holds a reply's draft", () => {
    const bars = taken("darkPaneEdge", gmail(MIMIC));

    expect(bars).toHaveLength(1);
    expect(bars[0]?.querySelector('[role="link"]')?.textContent).toBe("Reply");
  });
});

describe("the parts the live pass found light", () => {
  it.each<[HookName, number]>([
    ["darkPaneEdge", 1],
    ["darkAttachmentTile", 3],
    ["darkAttachmentText", 5],
    ["darkMessagePaint", 4],
  ])(
    "%s takes Gmail's own %i, and none of the same classes in a body or a draft",
    (name, count) => {
      const parts = taken(name, gmail(MIMIC));

      expect(parts).toHaveLength(count);
      expect(parts.filter(isMail)).toStrictEqual([]);
    }
  );

  it.each<HookName>([
    "darkCompose",
    "darkComposeText",
    "darkComposePills",
    "darkComposePaint",
  ])(
    "%s takes the maximised compose, which Gmail moves out of its dock, as it takes the docked one",
    (name) => {
      const docked = gmail("");
      const maximised = docked.replace(
        '<div class="AD"><div role="dialog">',
        '<div class="AD"><div class="Hd"></div></div><div><div class="nH Hd" role="dialog">'
      );
      const count = (html: string) => taken(name, html).length;

      expect(maximised).not.toBe(docked);
      expect(count(maximised)).toBe(count(docked));
      // Without its own class the moved dialog is no compose of Gmail's.
      expect(
        count(maximised.replace('class="nH Hd"', 'class="nH"'))
      ).toBeLessThan(count(docked));
    }
  );
});

describe("the dark theme's menus and dialogs", () => {
  it.each(popups)("%s takes Gmail's own %s", (name, role) => {
    const { root } = page(`<div role="${role}"></div>`);

    expect(
      select(root, guardedSelector(findHook(name), `[role="${role}"]`))
    ).toHaveLength(1);
  });

  it.each(
    popups.flatMap(([name, role]) =>
      Object.entries(POPUP_REFUSED).map(
        ([where, wrap]) =>
          [name, where, wrap(`<div role="${role}"></div>`), role] as const
      )
    )
  )("%s refuses one %s", (name, _where, html, role) => {
    const { root } = page(html);

    expect(select(root, `[role="${role}"]`)).toHaveLength(1);
    expect(
      select(root, guardedSelector(findHook(name), `[role="${role}"]`))
    ).toStrictEqual([]);
  });
});

describe("the dark theme's menus and dialogs, written in a message", () => {
  it.each(Object.entries(POPUP_REFUSED))(
    "take nothing of one %s, their text included",
    (_where, wrap) => {
      const { root } = page(wrap(POPUPS));

      expect(select(root, ".J-N-Jz")).toHaveLength(1);
      expect(
        RULES.filter((selector) => select(root, selector).length > 0)
      ).toStrictEqual([]);
    }
  );
});

const hooksOf = (html: string) => checkHealth(page(html)).hooks;

describe("the dark theme's health", () => {
  it("matches every surface Gmail draws", () => {
    const hooks = hooksOf(gmail(""));

    expect(
      DARK_HOOKS.filter((name) => hooks[name] !== "matched")
    ).toStrictEqual([]);
  });

  it("calls the pane broken when Gmail renames it in a thread", () => {
    expect(hooksOf(gmail("", "nH a98 renamed")).darkPane).toBe("broken");
  });

  it("calls the docked compose broken when Gmail renames its window", () => {
    expect(hooksOf(gmail("", undefined, "renamed")).darkCompose).toBe("broken");
  });

  it("calls the inline reply broken when Gmail renames its frame", () => {
    expect(
      hooksOf(
        gmail("")
          .replace('class="I5"', 'class="renamed"')
          .replace('class="IG"', 'class="renamed"')
          .replace('class="qz aiL"', 'class="renamed"')
      ).darkReply
    ).toBe("broken");
  });

  it("calls a body's card broken when the body shows outside every card", () => {
    expect(
      hooksOf(gmail("").replace('class="ii gt"', 'class="renamed"')).bodyCard
    ).toBe("broken");
  });

  it("calls the editor's card broken when a draft shows outside every card", () => {
    expect(
      hooksOf(gmail("").replaceAll('class="Ap"', 'class="renamed"')).editorCard
    ).toBe("broken");
  });

  it("leaves a menu or dialog absent when none is open", () => {
    const hooks = hooksOf('<h2 data-legacy-thread-id="t1"></h2>');

    expect([hooks.darkMenu, hooks.darkDialog]).toStrictEqual([
      "absent",
      "absent",
    ]);
  });
});

describe(popOutAutoDarkStylesheet, () => {
  const rules = popOutAutoDarkStylesheet()
    .split("\n")
    .map((rule) => ({
      selector: rule.slice(0, rule.lastIndexOf(" { ")),
      declarations: rule.slice(rule.lastIndexOf(" { ") + 3, -2),
    }));

  it("keeps Gmail's own page light and opts in each body's card and the editor's alone, on the card's shade, never mail written in Gmail's classes", () => {
    const { root } = page(gmail(MIMIC));
    const [first, ...cards] = rules;

    expect(popOutAutoDarkStylesheet().split("\n")[0]).toBe(AUTO_DARK_ROOT);
    expect(first?.selector).toBe(":root");
    expect(cards.map(({ declarations }) => declarations)).toStrictEqual(
      cards.map(
        () =>
          "color-scheme: light !important; background-color: rgb(230, 230, 230) !important;"
      )
    );
    expect(
      cards
        .flatMap(({ selector }) => select(root, selector))
        .map((element) => element.className)
    ).toStrictEqual(["ii gt", "Ap", "Ap"]);
  });
});

describe("a tab's sheet", () => {
  const [root, loader, hint, hintLink] = AUTO_DARK_TAB.split("\n").map(
    (rule) => ({
      selector: rule.slice(0, rule.lastIndexOf(" { ")),
      declarations: rule.slice(rule.lastIndexOf(" { ") + 3, -2),
    })
  );

  it("keeps Gmail's own page light and paints Gmail's loader as Gmail Dark's page, never an element of its id in mail", () => {
    const { root: document } = page(
      `<div id="loading">Loading</div>${gmail('<div id="loading">Mail</div>')}`
    );

    expect(`${root?.selector} { ${root?.declarations} }`).toBe(AUTO_DARK_ROOT);
    expect(loader?.declarations).toBe(
      "background-color: rgb(17, 17, 17) !important; color: rgba(255, 255, 255, 0.87) !important;"
    );
    expect(
      select(document, loader?.selector ?? "").map(
        (element) => element.textContent
      )
    ).toStrictEqual(["Loading"]);
  });

  it("gives the loader's hint Gmail Dark's text and its link Gmail Dark's link, and nothing of the same names in mail", () => {
    const { root: document } = page(
      `<div id="loading"><div class="msgb" id="stb-msg">Hint <a href="#">Link</a></div></div>${gmail(
        '<div id="loading"><div class="msgb">Mail <a href="#">Mail link</a></div></div>'
      )}`
    );

    expect([hint?.declarations, hintLink?.declarations]).toStrictEqual([
      "color: rgba(255, 255, 255, 0.87) !important;",
      "color: #a8c7fa !important;",
    ]);
    expect(
      select(document, hint?.selector ?? "").map((element) => element.id)
    ).toStrictEqual(["stb-msg", ""]);
    expect(
      select(document, hintLink?.selector ?? "").map(
        (element) => element.textContent
      )
    ).toStrictEqual(["Link"]);
  });
});
