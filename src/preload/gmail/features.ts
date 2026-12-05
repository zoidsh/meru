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
  /** The setup's sheets, and the switches once they come. */
  let kept:
    | { stylesheets: Record<GmailFeature, string>; switches?: GmailFeatures }
    | undefined;
  let page: FeaturePage = { dark: false, cardsBroken: false };

  const apply = () => {
    if (!kept?.switches) {
      return;
    }

    const inserting = insertedFeatures(kept.switches, page);

    for (const feature of GMAIL_FEATURES) {
      const key = inserted.get(feature);

      if (inserting[feature] && key === undefined) {
        inserted.set(feature, frame.insertCSS(kept.stylesheets[feature]));
      } else if (!inserting[feature] && key !== undefined) {
        frame.removeInsertedCSS(key);
        inserted.delete(feature);
      }
    }
  };

  return {
    /**
     * Keeps the first well-formed setup, and gives it back; any later one
     * changes nothing and gives nothing.
     */
    setup: (value: unknown): GmailSetup | undefined => {
      if (kept || !isGmailSetup(value)) {
        return undefined;
      }

      kept = { stylesheets: value.stylesheets };

      return value;
    },
    /** Applies `next` at once, or, before a setup, ignores it and says so. */
    switches: (next: GmailFeatures) => {
      if (!kept) {
        return false;
      }

      kept.switches = next;
      apply();

      return true;
    },
    page: (next: FeaturePage) => {
      page = next;
      apply();
    },
    current: () => kept?.switches,
  };
};
