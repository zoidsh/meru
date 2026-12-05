import { describe, expect, it } from "vitest";

import { GMAIL_FEATURES } from "#core/gmail-views.ts";
import type { GmailFeature, GmailFeatures } from "#core/gmail-views.ts";

import { createFeatureSheets } from "./features.ts";
import type { FeatureFrame } from "./features.ts";

const sheetsNamed = (prefix: string) =>
  Object.fromEntries(
    GMAIL_FEATURES.map((feature) => [feature, `/* ${prefix} ${feature} */`])
  ) as Record<GmailFeature, string>;

const SETUP = { stylesheets: sheetsNamed("main"), hooks: [] };

const OFF = Object.fromEntries(
  GMAIL_FEATURES.map((feature) => [feature, false])
) as GmailFeatures;

/** A frame that holds what was inserted, in order, by key. */
const fakeFrame = () => {
  const held = new Map<string, string>();
  let next = 0;
  const frame: FeatureFrame = {
    insertCSS: (css) => {
      next += 1;
      held.set(`key-${next}`, css);

      return `key-${next}`;
    },
    removeInsertedCSS: (key) => {
      held.delete(key);
    },
  };

  return { frame, held: () => [...held.values()] };
};

describe(createFeatureSheets, () => {
  it("inserts every sheet that is on from the setup's text, in the call that brings the switches", () => {
    const { frame, held } = fakeFrame();
    const sheets = createFeatureSheets(frame);

    sheets.setup(SETUP);

    expect(
      sheets.switches({
        ...OFF,
        hideInboxFooter: true,
        reverseConversation: true,
        replyForwardInPopOut: true,
      })
    ).toBeTruthy();
    expect(held()).toStrictEqual([
      SETUP.stylesheets.hideInboxFooter,
      SETUP.stylesheets.reverseConversation,
      SETUP.stylesheets.replyForwardInPopOut,
    ]);

    sheets.switches({ ...OFF, reverseConversation: true });

    expect(held()).toStrictEqual([SETUP.stylesheets.reverseConversation]);
    expect(sheets.current()).toStrictEqual({
      ...OFF,
      reverseConversation: true,
    });
  });

  it("keeps no switches and inserts nothing for switches that come before the setup", () => {
    const { frame, held } = fakeFrame();
    const sheets = createFeatureSheets(frame);

    expect(sheets.switches({ ...OFF, hideInboxFooter: true })).toBeFalsy();
    expect(sheets.current()).toBeUndefined();

    sheets.setup(SETUP);
    sheets.page({ dark: true, cardsBroken: false });

    expect(held()).toStrictEqual([]);
  });

  it("keeps the first well-formed setup and ignores any after it", () => {
    const { frame, held } = fakeFrame();
    const sheets = createFeatureSheets(frame);

    expect(
      sheets.setup({ stylesheets: { hideInboxFooter: "/* short */" } })
    ).toBeUndefined();
    expect(sheets.setup(SETUP)).toBe(SETUP);
    expect(
      sheets.setup({ stylesheets: sheetsNamed("second"), hooks: [] })
    ).toBeUndefined();
    sheets.switches({ ...OFF, hideInboxFooter: true });

    expect(held()).toStrictEqual([SETUP.stylesheets.hideInboxFooter]);
  });

  it("puts the dark theme's sheet in and takes it out as Gmail's theme and the cards decide", () => {
    const { frame, held } = fakeFrame();
    const sheets = createFeatureSheets(frame);
    const dark = SETUP.stylesheets.extendDarkTheme;

    sheets.setup(SETUP);
    sheets.switches({ ...OFF, extendDarkTheme: true });

    expect(held()).toStrictEqual([]);

    sheets.page({ dark: true, cardsBroken: false });

    expect(held()).toStrictEqual([dark]);

    sheets.page({ dark: true, cardsBroken: true });

    expect(held()).toStrictEqual([]);

    sheets.page({ dark: true, cardsBroken: false });
    sheets.switches({ ...OFF, extendDarkTheme: false });

    expect(held()).toStrictEqual([]);
  });

  it("inserts the dark theme's sheet with the switches when the page already reads Dark", () => {
    const { frame, held } = fakeFrame();
    const sheets = createFeatureSheets(frame);

    sheets.page({ dark: true, cardsBroken: false });
    sheets.setup(SETUP);
    sheets.switches({ ...OFF, extendDarkTheme: true });

    expect(held()).toStrictEqual([SETUP.stylesheets.extendDarkTheme]);
  });
});
