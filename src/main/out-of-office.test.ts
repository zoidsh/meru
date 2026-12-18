import { describe, expect, it } from "vitest";

import { createOutOfOffice } from "./out-of-office.ts";

const GMAIL_A = 11;
const GMAIL_A_AGAIN = 21;

const setup = () => {
  const outOfOffice = createOutOfOffice();
  let told = 0;

  outOfOffice.onChange(() => {
    told += 1;
  });

  return {
    report: (webContentsId: number, profileId: string, on: boolean) => {
      outOfOffice.report(webContentsId, { profileId, tabId: "gmail" }, on);
    },
    away: () =>
      ["a", "b"].filter((profileId) => outOfOffice.isOutOfOffice(profileId)),
    told: () => told,
  };
};

describe(createOutOfOffice, () => {
  it("holds a profile out of office from its page's word until the page says otherwise, telling each change once", () => {
    const app = setup();

    app.report(GMAIL_A, "a", false);
    app.report(GMAIL_A, "a", true);
    app.report(GMAIL_A, "a", true);

    expect([app.away(), app.told()]).toStrictEqual([["a"], 1]);

    app.report(GMAIL_A, "a", false);

    expect([app.away(), app.told()]).toStrictEqual([[], 2]);
  });

  it("lets go only of the word of the page that gave it, so an old page's end leaves a new page's word", () => {
    const app = setup();

    app.report(GMAIL_A, "a", true);
    app.report(GMAIL_A_AGAIN, "a", true);
    app.report(GMAIL_A, "a", false);

    expect(app.away()).toStrictEqual(["a"]);
  });
});
