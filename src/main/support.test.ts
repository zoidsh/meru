import { describe, expect, it } from "vitest";

import { silentLog } from "#core/log.fake.ts";
import { newProfile } from "#core/state.ts";
import type { State } from "#core/state.ts";
import { SUPPORT_ADDRESS, supportMailto } from "#core/support.ts";

import {
  createContactSupport,
  licenseMailto,
  supportTopicMailto,
} from "./support.ts";

const STATE: State = {
  version: 1,
  profiles: [newProfile("a", "Default"), newProfile("b", "Work")],
  selectedProfileId: "b",
};

const setup = (signedOut: readonly string[]) => {
  const composed: [string, string][] = [];
  const opened: string[] = [];
  const contact = createContactSupport({
    state: () => STATE,
    signedOut: (profileId) => signedOut.includes(profileId),
    compose: (profileId, mailto) => {
      composed.push([profileId, mailto]);
    },
    openExternal: (url) => {
      opened.push(url);

      return Promise.resolve();
    },
    log: silentLog,
  });

  return { contact, composed, opened };
};

describe(createContactSupport, () => {
  it("writes to support from the selected profile's Gmail, asking which profile of none", async () => {
    const { contact, composed, opened } = setup([]);

    await contact(licenseMailto());

    expect(composed).toStrictEqual([["b", supportMailto("Meru Pro license")]]);
    expect(opened).toStrictEqual([]);
  });

  it("hands the link to the system's mail app while the selected profile is signed out", async () => {
    const { contact, composed, opened } = setup(["b"]);

    await contact(licenseMailto());

    expect(composed).toStrictEqual([]);
    expect(opened).toStrictEqual([supportMailto("Meru Pro license")]);
  });
});

/** A `mailto:` link's fields as a mail app reads them. */
const fields = (mailto: string) => {
  const url = new URL(mailto);

  return {
    to: url.pathname,
    subject: url.searchParams.get("subject"),
    body: url.searchParams.get("body"),
  };
};

describe(supportTopicMailto, () => {
  const about = {
    appName: "Meru",
    version: "4.0.0",
    operatingSystem: "macOS 27.2 (arm64)",
  };

  it("starts a question and a feature request with their subject alone", () => {
    expect(
      (["question", "feature"] as const).map((topic) =>
        fields(supportTopicMailto(topic, about))
      )
    ).toStrictEqual([
      { to: SUPPORT_ADDRESS, subject: "Question: ", body: null },
      { to: SUPPORT_ADDRESS, subject: "Feature request: ", body: null },
    ]);
  });

  it("ends an issue's body with a blank line and one line of Meru's version and the system's, nothing more", () => {
    const mailto = supportTopicMailto("issue", about);

    expect(fields(mailto)).toStrictEqual({
      to: SUPPORT_ADDRESS,
      subject: "Issue: ",
      body: "\n\nMeru 4.0.0 on macOS 27.2 (arm64)",
    });
    expect(mailto).toContain(
      "subject=Issue%3A%20&body=%0A%0AMeru%204.0.0%20on"
    );
  });
});
