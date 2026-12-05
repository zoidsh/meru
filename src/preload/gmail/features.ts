import { isGmailSetup } from "#contract/gmail-channels.ts";
import type { GmailSetup } from "#contract/gmail-channels.ts";
import { GMAIL_FEATURES, insertedFeatures } from "#core/gmail-views.ts";
import type { GmailFeature, GmailFeatures } from "#core/gmail-views.ts";

/** What of `webFrame` the features' stylesheets need. */
export interface FeatureFrame {
  insertCSS: (css: string) => string;
  removeInsertedCSS: (key: string) => void;
}

/** What of the page decides whether the dark theme's sheet goes in. */
export interface FeaturePage {
  dark: boolean;
  cardsBroken: boolean;
}

/**
 * Each feature's stylesheet in the frame while it is on, from the sheets of
 * the document's first setup. Switches that come before a setup are not
 * kept, since there is nothing to insert for them; main always sends the
 * setup first.
 */
export const createFeatureSheets = (frame: FeatureFrame) => {
  const inserted = new Map<GmailFeature, string>();
  let stylesheets: Record<GmailFeature, string> | undefined;
  let switches: GmailFeatures | undefined;
  let page: FeaturePage = { dark: false, cardsBroken: false };

  const insert = (feature: GmailFeature, on: boolean) => {
    const key = inserted.get(feature);

    if (on && key === undefined && stylesheets) {
      inserted.set(feature, frame.insertCSS(stylesheets[feature]));
    } else if (!on && key !== undefined) {
      frame.removeInsertedCSS(key);
      inserted.delete(feature);
    }
  };

  const apply = () => {
    if (!switches) {
      return;
    }

    const inserting = insertedFeatures(switches, page);

    for (const feature of GMAIL_FEATURES) {
      insert(feature, inserting[feature]);
    }
  };

  return {
    /**
     * Keeps the first well-formed setup, and gives it back; any later one
     * changes nothing and gives nothing.
     */
    setup: (value: unknown): GmailSetup | undefined => {
      if (stylesheets !== undefined || !isGmailSetup(value)) {
        return undefined;
      }

      ({ stylesheets } = value);

      return value;
    },
    /** Applies `next` at once, or, before a setup, ignores it and says so. */
    switches: (next: GmailFeatures) => {
      if (!stylesheets) {
        return false;
      }

      switches = next;
      apply();

      return true;
    },
    page: (next: FeaturePage) => {
      page = next;
      apply();
    },
    current: () => switches,
  };
};
