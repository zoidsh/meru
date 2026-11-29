import { t } from "@lingui/core/macro";

import { scrub } from "#core/log.ts";
import type { Log } from "#core/log.ts";
import type { State } from "#core/state.ts";
import { supportMailto } from "#core/support.ts";

/** The email Contact support on the Meru Pro page starts. */
export const licenseMailto = () =>
  supportMailto(
    t({
      message: "Meru Pro license",
      comment:
        "Subject of the email to Meru's support that Contact support on the Meru Pro page of Settings starts, when the license can't be used",
    })
  );

/**
 * Starts the email `mailto` names, to Meru's support, as v3's Help menu
 * does: a compose window in the selected profile's Gmail, asking no profile.
 * While that profile is known to be signed out its Gmail can compose
 * nothing, so the link goes to the system's mail app instead. It is no link
 * handed to Meru, so it needs no Meru Pro.
 */
export const createContactSupport =
  ({
    state,
    signedOut,
    compose,
    openExternal,
    log,
  }: {
    state: () => State;
    signedOut: (profileId: string) => boolean;
    compose: (profileId: string, mailto: string) => void;
    /** Meru's own links' way out, which asks nothing. */
    openExternal: (url: string) => Promise<void>;
    log: Log;
  }) =>
  async (mailto: string) => {
    const { selectedProfileId } = state();

    if (signedOut(selectedProfileId)) {
      try {
        await openExternal(mailto);
      } catch (error) {
        log("support-email-failed", { code: scrub.code(error) });
      }

      return;
    }

    compose(selectedProfileId, mailto);
  };

/** What a Help menu item writes to support about. */
export type SupportTopic = "question" | "feature" | "issue";

/**
 * The email a Help menu item starts: its subject, which the person finishes,
 * and for an issue a body ending in one line with Meru's version and the
 * operating system's, nothing else, so the person sees all that is sent.
 */
export const supportTopicMailto = (
  topic: SupportTopic,
  {
    appName,
    version,
    operatingSystem,
  }: { appName: string; version: string; operatingSystem: string }
) => {
  switch (topic) {
    case "question": {
      return supportMailto(
        t({
          message: "Question: ",
          comment:
            "Start of the subject of the email to Meru's support that Help > Ask a Question… starts; the person writes the rest after it",
        })
      );
    }
    case "feature": {
      return supportMailto(
        t({
          message: "Feature request: ",
          comment:
            "Start of the subject of the email to Meru's support that Help > Request a Feature… starts; the person writes the rest after it",
        })
      );
    }
    case "issue": {
      return supportMailto(
        t({
          message: "Issue: ",
          comment:
            "Start of the subject of the email to Meru's support that Help > Report an Issue… starts; the person writes the rest after it",
        }),
        `\n\n${t({
          message: `${appName} ${version} on ${operatingSystem}`,
          comment:
            "Last line of the email to Meru's support that Help > Report an Issue… starts, below a blank line for the person's text; {appName} is the app's name, such as Meru, {version} its version, such as 4.0.0, and {operatingSystem} the system's name and version, such as macOS 27.2 (arm64)",
        })}`
      );
    }
    default: {
      return topic satisfies never;
    }
  }
};
