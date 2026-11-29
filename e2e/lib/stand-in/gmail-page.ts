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
