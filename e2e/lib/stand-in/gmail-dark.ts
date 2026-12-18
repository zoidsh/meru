import type { Page } from "@playwright/test";

/** Names of the parts of Gmail's page the dark theme takes, as a person reads them. */
export const DARK_PARTS = {
  pane: "Conversation",
  subject: "Dark thread",
  sender: "Stand-in sender",
  body: "Text of the dark thread",
  mimic: "Mail written in Gmail's own classes",
  reply: "Reply",
  compose: "New Message",
  to: "To recipients",
  editor: "Message Body",
  replyHeader: "Reply header",
  replyEditor: "Reply body",
  replyType: "Reply type",
  replyTypeMenu: "Choose the reply type",
  fromArrow: "Send from another address",
  showDetails: "Show details",
  replyPopOut: "Pop out reply",
  recipients: "Recipients of the reply",
  trimmed: "Show trimmed content",
  backdrop: "Behind the Send bar",
  replyBar: "Reply and forward",
  mimicReplyBar: "Reply bar written in mail",
  attachment: "Stand-in attachment.pdf",
  mimicAttachment: "Attachment written in mail.pdf",
  corner: "Folded corner",
  star: "Not starred",
  starred: "Starred",
  starredYellow: "Starred in yellow",
  mimicStar: "Star written in mail",
  subjectField: "Subject",
  mimicComposeHeader: "Compose header written in mail",
  labelDialog: "New label",
  cancel: "Cancel",
  create: "Create",
  mimicButton: "Button written in mail",
  quickSettings: "Quick settings",
  themeTile: "Theme",
} as const;

/** Names of the light pills of a reply (`reply`) or the docked compose (`docked`). */
export const pillNames = (where: "reply" | "docked") => ({
  toolbar: `Formatting options, ${where}`,
  bold: `Bold, ${where}`,
  font: `Sans Serif, ${where}`,
  undo: `Undo and redo, ${where}`,
  undoButton: `Undo, ${where}`,
  redoButton: `Redo, ${where}`,
});

/**
 * A starred star's blue, which read 2.19:1 on Gmail Dark's surface live, and
 * Google's yellow for the default star, which no live look has measured.
 */
export const STAR_BLUE = "rgb(11, 87, 208)";

export const STAR_YELLOW = "rgb(244, 180, 0)";

/** Gmail's hint in the Subject field, which read 3.08:1 on the dark window live. */
export const SUBJECT_HINT = "rgb(117, 117, 117)";

/**
 * The grey of the fold in an attachment tile's corner, beside the sprite's
 * white, which a live look recorded alone.
 */
const CORNER_FOLD = "rgb(218, 220, 224)";

/** Gmail's dark grey sprites, which the dark theme inverts. */
const SPRITE_GREY = "rgb(68, 68, 68)";

const spriteImage = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="${SPRITE_GREY}"/></svg>`
)}`;

/** Gmail's icon, filled as its button draws it whatever the button's state. */
const ICON = `<svg class="aoH" width="16" height="16"><rect width="16" height="16"/></svg>`;

/** The formatting bar and the undo and redo pill, wide enough to read a pixel clear of their icons. */
const pills = (where: "reply" | "docked") => {
  const names = pillNames(where);

  return `<div class="aX"><div class="J-Z" role="toolbar" aria-label="${names.toolbar}"><div class="J-Z-M-I-Jm" role="option" aria-selected="true">${names.font}</div><div class="aaA" role="img" aria-label="${names.bold}"></div><div class="J-Z-M-I-JG"></div></div></div>
        <div class="Bswxkd" role="group" aria-label="${names.undo}"><button aria-label="${names.undoButton}">${ICON}</button><button disabled aria-label="${names.redoButton}">${ICON}</button></div>`;
};

/**
 * An attachment's tile in a message's attachment block, as Gmail draws it:
 * its link, the box around the file type's icon and the bar with its name
 * and size, framed by a light 1 px border.
 */
const attachmentTile = (name: string) =>
  `<div class="hq gt"><div class="aQH"><span class="aZo"><a class="aQy e" role="link" tabindex="0" href="#attachment"><div><div class="aSG"></div><div class="aSI" role="img" aria-label="${DARK_PARTS.corner}, ${name}"></div><div class="aVY aZn"><div class="aZm"></div></div><div class="aSH"><div class="aYy"><div class="aYz"><div class="a12"><div class="aQA"><span class="aV3">${name}</span></div><div class="aYp"><span>12 KB</span></div></div></div></div></div></div></a></span></div></div>`;

/** Gmail's light shadow along the top of its sticky Reply and Forward bar. */
export const REPLY_BAR_SHADOW = "rgb(232, 234, 237) 0px -3px 2px -2px";

/** The colour of Gmail Dark's page, which says Gmail is Dark. */
const GMAIL_DARK_PAGE = "rgb(17, 17, 17)";

/**
 * What a sender can write into a body or a draft: Gmail's own classes and
 * roles, a menu, a dialog, a form and a body of Gmail's shape within.
 */
const HOSTILE_MAIL = `<div class="iY"><h2 class="hP">${DARK_PARTS.mimic}</h2><span class="gD" style="color: rgb(200, 0, 0)">Red</span><div class="btDi4d" role="group" aria-label="${DARK_PARTS.mimicReplyBar}"></div><div class="Hd" role="dialog"><div class="l m" role="group" aria-label="${DARK_PARTS.mimicComposeHeader}"></div></div><div class="zd" role="checkbox" aria-checked="false" aria-label="${DARK_PARTS.mimicStar}"><span class="T-KT"></span></div>${attachmentTile(DARK_PARTS.mimicAttachment)}</div>
          <div role="menu"><div class="J-N J-N-JT"><div class="J-N-Jz">Item<div class="J-N-JX"></div></div></div><div class="J-Kh"></div></div>
          <div role="alertdialog"><h3 class="uW2Fw-bHp">Title</h3><label>Label<input></label><span class="mUIrbf-anl">Link</span><button class="mUIrbf-I" data-mdc-dialog-action="ok" disabled><span class="mUIrbf-anl">${DARK_PARTS.mimicButton}</span></button></div>
          <div class="ii gt"><div class="a3s"><p>Nested</p></div></div>
          <table bgcolor="#ffeecc"><tr><td>Cell</td></tr></table>`;

/**
 * A thread in Gmail's conversation pane with a reply inline, and a docked
 * compose, in the classes the dark theme takes and with the white Gmail Dark
 * itself leaves on them. Gmail sets its text colour on the body's `.ii`, on
 * the reply's card and on the compose window,
 * and here, unlike Gmail, on nothing inside the editor's cell, so the
 * editor's colour is the card's to keep.
 */
const darkPane = (mail: string) => `<style>
      .iY, .AD .aaZ, td.Ap, td.I5, table.IG, .qz, .aDj.ahe { background-color: rgb(255, 255, 255); }
      .hP, .gD, .a3I { color: rgb(31, 31, 31); }
      .ii, .aoI, td.I5 { color: rgb(34, 34, 34); }
      .aX .J-Z, .Bswxkd { background-color: rgb(240, 244, 249); width: 240px; height: 32px; }
      .ajR { background-color: rgb(232, 234, 237); width: 120px; height: 24px; }
      .aaA, .J-Z-M-I-JG, .J-JN-M-I-JG, .Sz.SB { display: inline-block; width: 16px; height: 16px; background-color: ${SPRITE_GREY}; }
      .J-Z-M-I-Jm { display: inline-block; color: ${SPRITE_GREY}; }
      .Bswxkd button { padding: 0; border: 0; background: none; width: 16px; height: 16px; }
      svg.aoH { display: block; fill: ${SPRITE_GREY}; }
      .J-JN-M-I.Un { display: inline-flex; }
      .J-JN-M-I.Un::after { content: ""; width: 16px; height: 16px; background-color: ${SPRITE_GREY}; }
      img.ajz { display: block; width: 12px; height: 12px; }
      .oL.aDm { color: rgb(68, 71, 70); }
      .aC2 { background-color: rgb(255, 255, 255); height: 24px; }
      .btDi4d { box-shadow: ${REPLY_BAR_SHADOW}; }
      .aZo { display: inline-block; width: 180px; }
      .aQy, .aSG { display: block; background-color: rgb(255, 255, 255); }
      .aQy { color: inherit; text-decoration: none; }
      .l.m { background-color: rgb(240, 244, 249); }
      input.aoT::placeholder { color: ${SUBJECT_HINT}; }
      button.mUIrbf-I { border: 0; background: none; color: rgb(11, 87, 208); padding: 8px 16px; }
      button.eV8l8d:disabled, button.mUIrbf-I:disabled { background-color: rgb(241, 243, 244); color: rgba(60, 64, 67, 0.38); }
      button.eV8l8d:enabled { background-color: rgb(11, 87, 208); color: rgb(255, 255, 255); }
      .T-KT::before { content: ""; display: inline-block; width: 20px; height: 20px; background-color: ${SPRITE_GREY}; opacity: 0.71; }
      .T-KT.byM::before { background-color: ${STAR_BLUE}; opacity: 1; }
      .T-KT.byM[data-colour="yellow"]::before { background-color: ${STAR_YELLOW}; }
      .aSG { height: 40px; }
      .aQy { position: relative; }
      .aSI { position: absolute; top: 0; right: 0; width: 16px; height: 16px; }
      .aSI::after { content: ""; position: absolute; inset: 0; background-image: linear-gradient(to bottom left, rgb(255, 255, 255) 50%, ${CORNER_FOLD} 50%); }
      .aYy { background-color: rgb(245, 245, 245); border-top: 1px solid rgb(229, 229, 229); }
      .aV3 { color: rgb(119, 119, 119); }
      .aYp { color: rgb(170, 170, 170); }
      .aVY { border-top: 1px solid rgb(229, 229, 229); }
      .aZm { border-left: 1px solid rgb(229, 229, 229); }
      .aZm::after { content: ""; border-right: 1px solid rgb(229, 229, 229); }
    </style>
    <div class="nH a98 iY" role="region" aria-label="${DARK_PARTS.pane}">
      <h2 class="hP" data-legacy-thread-id="t1">${DARK_PARTS.subject}</h2>
      <div role="list"><div role="listitem"><div data-message-id="#msg-a:r9">
        <span class="gD">${DARK_PARTS.sender}</span>
        <table><tr><td class="ady"><div class="ajy" role="button" aria-label="${DARK_PARTS.showDetails}"><img class="ajz" alt="" src="${spriteImage}"></div></td>
          <td class="gH"><div class="zd" role="checkbox" aria-checked="false" tabindex="0" aria-label="${DARK_PARTS.star}"><span class="T-KT"></span></div><div class="zd" role="checkbox" aria-checked="true" tabindex="0" aria-label="${DARK_PARTS.starred}"><span class="T-KT byM"></span></div><div class="zd" role="checkbox" aria-checked="true" tabindex="0" aria-label="${DARK_PARTS.starredYellow}"><span class="T-KT byM" data-colour="yellow"></span></div></td></tr></table>
        <div class="gs"><div class="ii gt"><div class="a3s">
          <p>${DARK_PARTS.body}</p>
          ${mail}
        </div></div>${attachmentTile(DARK_PARTS.attachment)}</div>
      </div></div></div>
      <div class="btDi4d" role="group" aria-label="${DARK_PARTS.replyBar}"><span class="ams" role="link" tabindex="0">${DARK_PARTS.reply}</span></div>
      <div data-compose-id="r1"><table><tr><td class="I5">
        <table class="IG"><tr><td role="group" aria-label="${DARK_PARTS.replyHeader}" style="width: 240px; height: 32px"></td><td>
          <div class="J-JN-M-I Un" role="button" aria-label="${DARK_PARTS.replyTypeMenu}"><img class="mL" alt="${DARK_PARTS.replyType}" src="${spriteImage}"></div>
          <span class="oL aDm">${DARK_PARTS.recipients}</span><span class="Sz SB" role="img" aria-label="${DARK_PARTS.replyPopOut}"></span>
        </td></tr></table>
        <div class="qz aiL"><table><tr><td class="Ap"><div g_editable="true" contenteditable="true" role="textbox" aria-label="${DARK_PARTS.replyEditor}"><p>Reply text</p></div></td></tr></table>
          <div class="et"><div class="ajR" role="button" aria-label="${DARK_PARTS.trimmed}"><img class="ajT" alt="" src="${spriteImage}"></div></div></div>
        ${pills("reply")}
      </td></tr></table><div class="aDj ahe"><div class="aC2" role="img" aria-label="${DARK_PARTS.backdrop}"></div><div class="aC3"></div></div></div>
    </div>`;

const DARK_COMPOSE = `<div class="AD"><div class="aoI" role="dialog" aria-label="${DARK_PARTS.compose}">
      <div class="l m"><h2 class="a3E"><div class="a3I">${DARK_PARTS.compose}</div></h2></div>
      <div class="aaZ"><div data-compose-id="c1">
        <div class="aGb"><input class="agP" aria-label="${DARK_PARTS.to}"><input class="aoT" placeholder="${DARK_PARTS.subjectField}"></div>
        <div class="az2"><div class="J-JN-M-I-JG" role="img" aria-label="${DARK_PARTS.fromArrow}"></div></div>
        <table><tr><td class="Ap"><div g_editable="true" contenteditable="true" role="textbox" aria-label="${DARK_PARTS.editor}"><p>Draft text</p><div class="aaZ">Pasted</div>${HOSTILE_MAIL.replace(DARK_PARTS.mimic, "Pasted heading")}</div></td></tr></table>
        ${pills("docked")}
      </div></div>
    </div></div>`;

/**
 * A newsletter as senders write one: tables with their own backgrounds, a
 * section the sender made dark, brand buttons, a pale notice and a grey
 * table, the kind of mail Chromium's auto dark has to take.
 */
export const RICH_MAIL = {
  heading: "Stand-in weekly",
  html: `<table width="100%" cellpadding="16" style="background-color: #ffffff; font-family: Arial, sans-serif">
          <tr><td style="background-color: #1a73e8; color: #ffffff"><h1 style="margin: 0">Stand-in weekly</h1></td></tr>
          <tr><td style="color: #202124">Plain text on the sender's white, with <a href="https://example.com/">a link</a>.</td></tr>
          <tr><td style="background-color: #fff8e1; color: #5f4b00">A pale notice the sender set on light yellow.</td></tr>
          <tr><td style="background-color: #202124; color: #e8eaed">A section the sender made dark.</td></tr>
          <tr><td><span style="background-color: #e91e63; color: #ffffff; padding: 8px 16px; border-radius: 4px">Pink button</span>
            <span style="background-color: #ffd600; color: #000000; padding: 8px 16px; border-radius: 4px">Yellow button</span>
            <span style="background-color: #34a853; color: #ffffff; padding: 8px 16px; border-radius: 4px">Green button</span></td></tr>
          <tr><td><table cellpadding="6" style="border-collapse: collapse"><tr style="background-color: #cccccc"><td>Grey</td><td>table</td></tr><tr style="background-color: #eeeeee"><td>Light</td><td>grey</td></tr></table></td></tr>
        </table>`,
} as const;

/**
 * Moves the stand-in to an open thread with a compose docked over it, in
 * Gmail's Dark theme or its Default one, its body holding `mail` after its
 * own line of text.
 */
export const openDarkThread = (
  view: Page,
  dark: boolean,
  mail: string = HOSTILE_MAIL
) =>
  view.evaluate(
    ([pane, compose, page]) => {
      document.body.style.backgroundColor = page;
      document.querySelector('[gh="tl"]')?.setAttribute("hidden", "");
      document
        .querySelector('[role="main"]')
        ?.insertAdjacentHTML("beforeend", pane);
      document.body.insertAdjacentHTML("beforeend", compose);
      location.hash = "#inbox/t1";
    },
    [darkPane(mail), DARK_COMPOSE, dark ? GMAIL_DARK_PAGE : ""] as const
  );

/**
 * Maximises the docked compose as Gmail does, moving its dialog out of `.AD`
 * to the end of the page under Gmail's class for it, or docks it back.
 */
export const maximiseCompose = (view: Page, maximised: boolean) =>
  view.evaluate((full) => {
    const dialog = document
      .querySelector('[data-compose-id="c1"]')
      ?.closest('[role="dialog"]');
    const dock = document.querySelector(".AD");

    if (!dialog || !dock) {
      throw new Error("The stand-in has no docked compose");
    }

    dialog.classList.toggle("Hd", full);
    (full ? document.body : dock).append(dialog);
  }, maximised);

/**
 * Opens Gmail's dialog for a new label, as its navigation's plus does: a
 * name, Cancel and Create, which stays disabled until a name is typed.
 */
export const openLabelDialog = (view: Page) =>
  view.evaluate(
    (names) => {
      document.body.insertAdjacentHTML(
        "beforeend",
        `<div class="uW2Fw-bHo" role="alertdialog" aria-modal="true" aria-label="${names.dialog}"><h2 class="uW2Fw-bHp">${names.dialog}</h2>
        <input type="text" aria-label="Label name">
        <div class="uW2Fw-bHg"><button class="mUIrbf-I Rb6pkf" data-mdc-dialog-action="cancel"><span class="mUIrbf-anl">${names.cancel}</span></button><button class="mUIrbf-I eV8l8d" data-mdc-dialog-action="ok" disabled><span class="mUIrbf-anl">${names.create}</span></button></div></div>`
      );

      const dialog = document.querySelector('[role="alertdialog"].uW2Fw-bHo');
      const create = dialog?.querySelector<HTMLButtonElement>(".eV8l8d");

      dialog?.querySelector("input")?.addEventListener("input", (event) => {
        if (create) {
          create.disabled = (event.target as HTMLInputElement).value === "";
        }
      });
    },
    {
      dialog: DARK_PARTS.labelDialog,
      cancel: DARK_PARTS.cancel,
      create: DARK_PARTS.create,
    }
  );

/** Turns Gmail's theme Dark or back, then moves within the page, as Gmail would. */
export const setGmailDark = (view: Page, dark: boolean) =>
  view.evaluate(
    (page) => {
      document.body.style.backgroundColor = page;
      location.hash = `#inbox/t1/${page === "" ? "default" : "dark"}`;
    },
    dark ? GMAIL_DARK_PAGE : ""
  );

/**
 * Picks Gmail's theme as its picker does, which applies it 300 ms after the
 * press (275 to 340 ms measured live), so a read only at the next frame sees
 * the theme before it.
 */
export const pickGmailTheme = async (view: Page, dark: boolean) => {
  await view.evaluate(
    (page) => {
      addEventListener(
        "pointerup",
        () => {
          setTimeout(() => {
            document.body.style.backgroundColor = page;
          }, 300);
        },
        { once: true }
      );
    },
    dark ? GMAIL_DARK_PAGE : ""
  );
  await view.getByRole("heading", { name: DARK_PARTS.subject }).click();
};

/**
 * Gmail's quick settings, a white menu whose tile picks Gmail's theme Dark
 * or Default, 300 ms after a click or Enter on it, as Gmail's applies a pick.
 * The page keeps when the pick came, `themePickedAt`, and when it applied,
 * `themeAppliedAt`, by `performance.now()`.
 */
export const armQuickSettings = (view: Page, dark: boolean) =>
  view.evaluate(
    ([page, names]) => {
      // The mail on the page holds a menu of a sender's too.
      const own = `[role="menu"][aria-label="${names.menu}"]`;

      if (!document.querySelector(own)) {
        document.body.insertAdjacentHTML(
          "beforeend",
          `<div role="menu" aria-label="${names.menu}" style="position: fixed; top: 8px; right: 8px; width: 200px; height: 80px; background-color: rgb(255, 255, 255)"><div role="menuitemradio" tabindex="0" aria-label="${names.tile}" style="width: 40px; height: 40px"></div></div>`
        );
      }

      const tile = document.querySelector(`${own} [role="menuitemradio"]`);
      const controller = new AbortController();
      const pick = () => {
        controller.abort();
        Reflect.set(window, "themePickedAt", performance.now());
        setTimeout(() => {
          document.body.style.backgroundColor = page;
          Reflect.set(window, "themeAppliedAt", performance.now());
        }, 300);
      };

      Reflect.deleteProperty(window, "themePickedAt");
      Reflect.deleteProperty(window, "themeAppliedAt");
      tile?.addEventListener("click", pick, { signal: controller.signal });
      tile?.addEventListener(
        "keydown",
        (event) => {
          if ((event as KeyboardEvent).key === "Enter") {
            pick();
          }
        },
        { signal: controller.signal }
      );
    },
    [
      dark ? GMAIL_DARK_PAGE : "",
      { menu: DARK_PARTS.quickSettings, tile: DARK_PARTS.themeTile },
    ] as const
  );
