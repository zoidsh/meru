import { describe, expect, it } from "vitest";

import { isMailtoUrl } from "./mailto.ts";
import { SUPPORT_ADDRESS, supportMailto } from "./support.ts";

describe(supportMailto, () => {
  it("writes to support with the subject encoded, a link Meru composes", () => {
    const link = supportMailto("Meru Pro license & key?");

    expect(link).toBe(
      `mailto:${SUPPORT_ADDRESS}?subject=Meru%20Pro%20license%20%26%20key%3F`
    );
    expect(isMailtoUrl(link)).toBeTruthy();
  });

  it("writes a body encoded after the subject, its line breaks too", () => {
    const link = supportMailto(
      "Issue: ",
      "\n\nMeru 4.0.0 on macOS 27.2 (arm64)"
    );

    expect(link).toBe(
      `mailto:${SUPPORT_ADDRESS}?subject=Issue%3A%20&body=%0A%0AMeru%204.0.0%20on%20macOS%2027.2%20(arm64)`
    );
    expect(isMailtoUrl(link)).toBeTruthy();
  });
});
