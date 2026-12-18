import type { Page } from "@playwright/test";

export const STAND_IN_TITLE = "Gmail stand-in";

/** The name of the text field on the Gmail stand-in. */
export const DRAFT_LABEL = "Draft";

/** Names of the stand-in's parts that Meru's hides take, as a person reads them. */
export const GMAIL_PARTS = {
  promo: "Workspace offer",
  upgrade: "Upgrade",
  policy: "Programme policies",
  search: "Search mail",
  list: "Messages",
} as const;

/** How long the stand-in's loader covers its page. */
export const LOADER_MS = 1000;

/**
 * Gmail's loader as its page draws it: a child of the body, over the page,
 * white by Gmail's own rule, with its hint in black and the hint's link,
 * gone once Gmail has drawn its view.
 */
export const LOADER_MARKUP = `<style>#loading { background: #fff; color: rgb(32, 33, 36); position: fixed; inset: 0; z-index: 1000; display: flex; flex-direction: column; align-items: center; justify-content: center; } .msgb { color: #000; } .msgb a { color: #1155cc; }</style>
    <div id="loading">Loading Gmail stand-in<div class="msgb" id="stb-msg">Having trouble loading the stand-in? <a href="#">Load the basic stand-in</a></div></div>
    <script>setTimeout(() => document.getElementById("loading").remove(), ${LOADER_MS});</script>`;

/**
 * Just the anchors Meru's hooks into Gmail look for, in Gmail's own
 * attributes and nothing of its classes or layout.
 */
export const GMAIL_MARKUP = `<header>
      <form><input aria-label="${GMAIL_PARTS.search}"></form>
      <div data-pep-id="global-pep-gmail" data-rp-onramp-container><a href="#upgrade">${GMAIL_PARTS.upgrade}</a></div>
    </header>
    <div role="main">
      REFRESH_CONTROL
      <div data-rp-onramp-container><p>${GMAIL_PARTS.promo}</p></div>
      <div gh="tl"><table aria-label="${GMAIL_PARTS.list}"><tr><td>Row</td></tr></table></div>
      <div role="contentinfo"><a href="https://www.google.com/gmail/about/policy/">${GMAIL_PARTS.policy}</a></div>
    </div>`;

export const COMPOSES_OPENED = "Composes opened";

/** What the stand-in says it opened for a new email: docked, or its pop-out. */
export const COMPOSE_OPENED = { docked: "docked", popOut: "pop-out" } as const;

/**
 * Gmail's Compose button and its `c` key, as the live page answers them: a
 * plain click, Enter or Space on the focused button (on `keydown`) and a
 * plain `c` (on `keypress`) dock a compose, while a Shift click and Shift+C
 * open the pop-out, a window on `popOut`; the page's own `#compose` docks
 * one too. Each says what it opened in a list the test reads.
 */
export const composeMarkup = (
  popOut: string
) => `<div gh="cm" role="button" tabindex="0">Compose</div>
    <ol aria-label="${COMPOSES_OPENED}"></ol>
    <script>
      (() => {
        const button = document.querySelector('[gh="cm"]');
        let windows = 0;
        const opened = (how) => {
          const item = document.createElement("li");

          item.textContent = how;
          document.querySelector('[aria-label="${COMPOSES_OPENED}"]').append(item);
        };
        const popOut = () => {
          windows += 1;
          opened("${COMPOSE_OPENED.popOut}");
          window.open("${popOut}?ver=1#cmid%253D" + windows, "compose" + windows, "width=640,height=480");
        };

        button.addEventListener("click", (event) => {
          if (event.shiftKey) {
            popOut();
          } else {
            opened("${COMPOSE_OPENED.docked}");
          }
        });
        button.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            opened("${COMPOSE_OPENED.docked}");
          }
        });
        document.addEventListener("keypress", (event) => {
          if (event.target.closest("input, textarea, select, [contenteditable]")) {
            return;
          }

          if (event.key === "C" && event.shiftKey) {
            popOut();
          } else if (event.key.toLowerCase() === "c") {
            opened("${COMPOSE_OPENED.docked}");
          }
        });
        addEventListener("hashchange", () => {
          if (location.hash === "#compose") {
            opened("${COMPOSE_OPENED.docked}");
          }
        });
      })();
    </script>`;

/**
 * Gmail's count beside Inbox, as its live page draws it: `text` as Gmail
 * writes it, "1 : 2" under Important first, or none, as at 0.
 */
const inboxCount = (text: string | undefined) =>
  text === undefined ? "" : `<div class="bsU">${text}</div>`;

/** Inbox's row in Gmail's navigation, its count beside it. */
export const inboxRowMarkup = (count: string | undefined) =>
  `<div role="navigation"><div class="aio"><span class="nU"><a href="#inbox">Inbox</a></span>${inboxCount(count)}</div></div>`;

/** Sets the count beside Inbox in the page, as Gmail redraws it; none for undefined. */
export const setInboxCount = (view: Page, count: string | undefined) =>
  view.evaluate((markup) => {
    const row = document.querySelector(".aio");

    row?.querySelector(".bsU")?.remove();
    row?.insertAdjacentHTML("beforeend", markup);
  }, inboxCount(count));

/** What the stand-in's Refresh says once pressed `n` times. */
export const refreshedTimes = (n: number) => `Refreshed ${n} times`;

/**
 * Gmail's Refresh, which counts a press only as Gmail's does, by the whole
 * pointer and mouse sequence, so `click()` alone is no press. Under another
 * action code it stands for a Refresh Gmail has renamed.
 */
export const refreshMarkup = (
  act: string
) => `<div gh="mtb"><div act="${act}" role="button" tabindex="0">Refresh</div></div>
      <p id="refreshed">${refreshedTimes(0)}</p>
      <script>
        (() => {
          const control = document.querySelector('[act="${act}"]');
          let seen = [];
          let presses = 0;
          for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
            control.addEventListener(type, () => seen.push(type));
          }
          control.addEventListener("mousedown", () => control.focus());
          control.addEventListener("click", () => {
            if (seen.join() === "pointerdown,mousedown,pointerup,mouseup") {
              presses += 1;
              document.getElementById("refreshed").textContent = "Refreshed " + presses + " times";
            }
            seen = [];
          });
        })();
      </script>`;

/** Names of a stand-in thread's parts, as a person reads them. */
export const THREAD_PARTS = {
  message: (n: number) => `Message ${n}`,
  text: (n: number) => `Text of message ${n}`,
  attachment: (n: number) => `attachment-${n}.pdf`,
  quoted: (n: number) => `Quoted in message ${n}`,
  showTrimmed: "Show trimmed content",
} as const;

/**
 * One open message of a thread in Gmail's markup, cut to what the thread
 * features take: its body with the quote Gmail folds behind its toggle, and
 * its attachment block below.
 */
export const threadMessage = (
  n: number
) => `<div role="listitem" aria-label="${THREAD_PARTS.message(n)}">
      <div class="Bk"><div class="G2"><div data-message-id="#msg-a:r${n}"><div class="gs"><div>
        <div class="ii gt adO"><div class="a3s"><div>
          <p>${THREAD_PARTS.text(n)}</p>
          <div class="yj6qo ajU"><div class="ajR" role="button" tabindex="0" aria-label="${THREAD_PARTS.showTrimmed}">•••</div></div>
          <div class="adL"><div class="adm"></div><div class="h5"><p>${THREAD_PARTS.quoted(n)}</p></div></div>
        </div></div></div>
        <div class="hq gt"><div class="hp"></div><span download_url="x"><a href="#download-${n}">${THREAD_PARTS.attachment(n)}</a></span></div>
      </div></div></div></div></div>
    </div>`;

/**
 * An open thread of `count` messages, oldest first, with Gmail's own rules
 * for what it folds: put in the stand-in's main region, as Gmail draws one.
 */
const threadMarkup = (count: number) => `<style>
      .adL, .h5 { display: none; }
      .G2 { border-top: 1px solid gray; }
      [role="listitem"]:first-child .G2 { border-top: none; }
    </style>
    <h2 data-legacy-thread-id="t1">Thread</h2>
    <div role="list">${Array.from({ length: count }, (_, index) => threadMessage(index + 1)).join("")}</div>`;

/** Moves the stand-in to an open thread of `count` messages, as Gmail draws one. */
export const openThread = (view: Page, count: number) =>
  view.evaluate((markup) => {
    document.querySelector('[gh="tl"]')?.setAttribute("hidden", "");
    document
      .querySelector('[role="main"]')
      ?.insertAdjacentHTML("beforeend", markup);
    location.hash = "#inbox/t1";
  }, threadMarkup(count));

/** The links below a thread, by the name a person reads, as Gmail's live page has them. */
export const REPLY_LINKS = {
  reply: "Reply",
  replyAll: "Reply all",
  forward: "Forward",
} as const;

export const REPLIES_OPENED = "Replies opened";

/** What the stand-in says it opened for a click on a reply link. */
export const replyOpened = (name: string, docked: boolean) =>
  `${name}, ${docked ? "docked" : "inline"}`;

/**
 * Puts Gmail's row of reply links below the open thread's newest message,
 * two links or, for a thread of several recipients, three, unless `links` is
 * 0, as on a thread holding a draft; and a Reply in the message's header,
 * which no setting takes. Each opens a reply as Gmail does, docked with Shift
 * held and inline without, and says so in a list the test reads.
 */
export const showReplyRow = (view: Page, links: 0 | 2 | 3) =>
  view.evaluate(
    ([count, names, listName]) => {
      const kinds = [
        ["bkH", names.reply],
        ["bkI", names.replyAll],
        ["bkG", names.forward],
      ].filter((_kind, index) => count === 3 || index !== 1);
      const row =
        count === 0
          ? ""
          : `<div class="amn">${kinds.map(([kind, name]) => `<span class="ams ${kind}" role="link" tabindex="0">${name}</span>`).join("")}<div>React</div></div>`;
      const items = document.querySelectorAll(
        '[role="list"] > [role="listitem"]'
      );

      [...items]
        .at(-1)
        ?.insertAdjacentHTML(
          "beforeend",
          `${row}<span class="header-reply" role="link" tabindex="0" aria-label="${names.reply} from the header">Reply</span><ol aria-label="${listName}"></ol>`
        );
      document.addEventListener("click", (event) => {
        const link =
          event.target instanceof Element
            ? event.target.closest('span[role="link"]')
            : null;

        if (link) {
          const item = document.createElement("li");

          item.textContent = `${link.getAttribute("aria-label") ?? link.textContent}, ${event.shiftKey ? "docked" : "inline"}`;
          document.querySelector(`[aria-label="${listName}"]`)?.append(item);
        }
      });
    },
    [links, REPLY_LINKS, REPLIES_OPENED] as const
  );

/**
 * Gmail's bar after a send, as its live page has it: the notice, then its
 * Undo and View message links, in the bar at the top of the window.
 */
export const SENT_NOTICE_MARKUP = `<div class="b8 UC"><div class="vh"><span class="aT"><span class="bAq">Message sent</span><span id="link_undo" class="ag a8k" role="link">Undo</span><span id="link_vsm" class="ag a8k" role="link">View message</span></span></div></div>`;

/**
 * Makes the sent notice's Undo behave as Gmail's does: the bar goes at once
 * and the draft comes back only after `ms`, Gmail's round trip.
 */
export const answerUndoLate = (page: Page, ms: number) =>
  page.evaluate((wait) => {
    document.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.id === "link_undo") {
        document.querySelector(".b8.UC")?.remove();
        setTimeout(() => {
          document.body.insertAdjacentHTML(
            "beforeend",
            '<div data-compose-id="1">Draft</div>'
          );
        }, wait);
      }
    });
  }, ms);

/** Shows Gmail's sent notice in the page, or takes it away. */
export const showSentNotice = (page: Page, shown: boolean) =>
  page.evaluate(
    ([markup, show]) => {
      document.querySelector(".b8.UC")?.remove();

      if (show) {
        document.body.insertAdjacentHTML("afterbegin", markup);
      }
    },
    [SENT_NOTICE_MARKUP, shown] as const
  );

/** Gmail's own grey for a label it has no color for, on a chip and an icon. */
export const LABEL_GREY = "rgb(225, 227, 225)";

/**
 * Shows the label named `name` where Gmail does, in its live page's markup:
 * a chip on the list's row, a chip with its remove button in an open
 * thread's header, and its row in the navigation with its icon. Each takes
 * the name as Gmail sets it, in `title`, `data-name` or `data-label-name`; a
 * nested label's chips and row carry its whole path, its link the last part.
 */
export const showLabel = (view: Page, name: string) =>
  view.evaluate(
    ([label, grey]) => {
      // oxlint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, which gets this function alone
      const element = (
        tag: string,
        attributes: Record<string, string>,
        ...children: (Node | string)[]
      ) => {
        const made = document.createElement(tag);

        for (const [attribute, value] of Object.entries(attributes)) {
          made.setAttribute(attribute, value);
        }

        made.append(...children);

        return made;
      };
      const chipStyle = `background-color: ${grey}; border-color: ${grey};`;

      document
        .querySelector('[gh="tl"] td')
        ?.append(
          element(
            "div",
            { class: "at", title: label, style: chipStyle },
            element(
              "div",
              { class: "au", style: `border-color: ${grey}` },
              element("div", { class: "av", style: "color: #444746" }, label)
            )
          )
        );
      document.querySelector('[role="main"]')?.prepend(
        element(
          "div",
          { class: "ahR" },
          element(
            "div",
            {
              class: "hN",
              role: "button",
              "data-name": label,
              "aria-label": `Search for all messages with label ${label}`,
              style: chipStyle,
            },
            label
          ),
          element("div", {
            class: "hO",
            role: "button",
            "data-name": label,
            "aria-label": `Remove label ${label} from this conversation`,
            style: chipStyle,
          })
        )
      );
      document.body.prepend(
        element(
          "div",
          { role: "navigation" },
          element(
            "div",
            { class: "aim" },
            element(
              "div",
              { class: "TO" },
              element("div", {
                class: "qj aEe qr",
                style: `display: inline-block; width: 20px; height: 20px; background-color: ${grey}`,
              }),
              element(
                "a",
                { href: `#label/${encodeURIComponent(label)}` },
                label.split("/").at(-1) ?? label
              ),
              element("div", {
                class: "pM",
                role: "button",
                "data-label-name": label,
                "aria-label": `Options for ${label}`,
              })
            )
          )
        )
      );
    },
    [name, LABEL_GREY] as const
  );

/** The fill and text color of each of a label's parts that `showLabel` drew. */
export const labelPaint = (view: Page, name: string) =>
  view.evaluate((label) => {
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, which gets this function alone
    const paint = (element: Element | null | undefined) => {
      if (!element) {
        return null;
      }

      const style = getComputedStyle(element);

      return { fill: style.backgroundColor, text: style.color };
    };
    const named = (attribute: string) =>
      [...document.querySelectorAll(`[${attribute}]`)].find(
        (element) => element.getAttribute(attribute) === label
      );
    const chip = named("title");

    return {
      listChip: paint(chip)?.fill,
      listText: paint(chip?.querySelector(".av"))?.text,
      threadChip: paint(named("data-name"))?.fill,
      threadText: paint(named("data-name"))?.text,
      navIcon: paint(
        named("data-label-name")?.closest(".aim")?.querySelector(".aEe")
      )?.fill,
    };
  }, name);

/** One part's color of those `labelPaint` reads. */
export const labelPart = async (
  view: Page,
  name: string,
  part: keyof Awaited<ReturnType<typeof labelPaint>>
) => {
  const paint = await labelPaint(view, name);

  return paint[part];
};

/** What the stand-in's out-of-office banner says. */
export const OUT_OF_OFFICE_BANNER = "Your out-of-office reply is on";

/**
 * Shows Gmail's out-of-office banner at the top of the page, or takes it
 * away, in the shape v3 reads: the element Gmail names `:7`, which it keeps
 * empty and hidden with the reply off, holding a `div` it names `:k`.
 */
export const showOutOfOffice = (view: Page, shown: boolean) =>
  view.evaluate(
    ([text, show]) => {
      let holder = document.querySelector(String.raw`#\:7`);

      if (!holder) {
        holder = document.createElement("div");
        holder.id = ":7";
        document.body.prepend(holder);
      }

      holder.replaceChildren();
      holder.toggleAttribute("hidden", !show);

      if (show) {
        const banner = document.createElement("div");

        banner.id = ":k";
        banner.textContent = text;
        holder.append(banner);
      }
    },
    [OUT_OF_OFFICE_BANNER, shown] as const
  );
