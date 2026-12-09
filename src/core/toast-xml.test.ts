import { describe, expect, it } from "vitest";

import { toastXml } from "./toast-xml.ts";

const ID = "6f1c1c1e-6a51-4b7e-9a39-0c5c2f0b8d11";
const AUDIO =
  "file:///C:/Users/Ada%20Lovelace/AppData/Roaming/Meru/notification-sounds/welcome-40-1a2b3c4d.wav";
const SOUND = `<audio src="${AUDIO}"/>`;

const visual = (lines: string) =>
  `<toast><visual><binding template="ToastGeneric">${lines}</binding></visual>${SOUND}</toast>`;

describe(toastXml, () => {
  it("is Electron's own toast for the same options, with the sound added", () => {
    // What Electron 45's GetToastXml writes for a title, a body and two
    // buttons, not silent: the same, less the audio.
    const electrons =
      '<toast><visual><binding template="ToastGeneric"><text>Ada</text><text>Lunch?</text></binding></visual>' +
      `<actions><action activationType="foreground" arguments="type=action&amp;action=0&amp;tag=${ID}" content="Archive"/>` +
      `<action activationType="foreground" arguments="type=action&amp;action=1&amp;tag=${ID}" content="Mark as read"/></actions></toast>`;

    expect(
      toastXml({
        id: ID,
        title: "Ada",
        body: "Lunch?",
        actions: ["Archive", "Mark as read"],
        audio: AUDIO,
      })
    ).toBe(electrons.replace("</toast>", `${SOUND}</toast>`));
  });

  it("keeps one that is never to expire as a reminder, with Windows' own dismiss first", () => {
    expect(
      toastXml({
        id: ID,
        title: "Calendar",
        body: "Standup at 10:00",
        actions: ["Join"],
        timeoutType: "never",
        audio: AUDIO,
      })
    ).toBe(
      '<toast scenario="reminder"><visual><binding template="ToastGeneric"><text>Calendar</text><text>Standup at 10:00</text></binding></visual>' +
        '<actions><action activationType="system" arguments="dismiss" content=""/>' +
        `<action activationType="foreground" arguments="type=action&amp;action=0&amp;tag=${ID}" content="Join"/></actions>` +
        `${SOUND}</toast>`
    );
  });

  it("writes one line when the body or the title is empty, as Electron does, and no actions without buttons", () => {
    expect(
      toastXml({
        id: ID,
        title: "Downloaded report.pdf",
        body: "",
        audio: AUDIO,
      })
    ).toBe(visual("<text>Downloaded report.pdf</text>"));
    expect(toastXml({ id: ID, title: "", body: "Lunch?", audio: AUDIO })).toBe(
      visual("<text>Lunch?</text>")
    );
    expect(toastXml({ id: ID, title: "", body: "", audio: AUDIO })).toBe(
      visual("<text>[no message]</text>")
    );
  });

  it("escapes what came from mail, so no subject can end an element or open one", () => {
    const xml = toastXml({
      id: ID,
      title: `"Ada" <ada@example.com> & co`,
      body: "Re: ]]><audio src='x'/> <![CDATA[ & </text>\r\nnext",
      actions: [`Say "hi" & <go>`],
      audio: AUDIO,
    });

    expect(xml).toBe(
      '<toast><visual><binding template="ToastGeneric">' +
        '<text>"Ada" &lt;ada@example.com&gt; &amp; co</text>' +
        "<text>Re: ]]&gt;&lt;audio src='x'/&gt; &lt;![CDATA[ &amp; &lt;/text&gt;&#13;\nnext</text>" +
        "</binding></visual><actions>" +
        `<action activationType="foreground" arguments="type=action&amp;action=0&amp;tag=${ID}" content="Say &quot;hi&quot; &amp; &lt;go&gt;"/>` +
        `</actions>${SOUND}</toast>`
    );
    expect(xml.match(/<audio /gu)).toHaveLength(1);
  });

  it("escapes the sound's URL as an attribute", () => {
    expect(
      toastXml({
        id: ID,
        title: "Ada",
        body: "Lunch?",
        audio: 'file:///C:/a&b/"c".wav',
      })
    ).toContain('<audio src="file:///C:/a&amp;b/&quot;c&quot;.wav"/>');
  });

  it("drops a character XML cannot hold, so one never fails the toast", () => {
    expect(
      toastXml({
        id: ID,
        title: `A\u0000d\u0008a\uFFFF`,
        body: `Lone \uD800 surrogate, kept \u{1F600}\tand tab`,
        audio: AUDIO,
      })
    ).toContain(
      "<text>Ada</text><text>Lone  surrogate, kept \u{1F600}\tand tab</text>"
    );
  });
});
