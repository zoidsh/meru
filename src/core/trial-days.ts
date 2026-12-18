const DAY = 24 * 60 * 60 * 1000;

// No local day is longer than 25 hours, the longest a clock change makes one.
const LONGEST_DAY = 25 * 60 * 60 * 1000;

// Made afresh each time: a format keeps the zone it was made in, and the
// device's may change while Meru runs, as for a person who travels.
const deviceFormat = () =>
  new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
  });

/**
 * The calendar day `instant` falls on in the device's zone, as a count of
 * days, so two of them subtract to the days between, whatever a clock change
 * does to the hours.
 */
export const localDay = (instant: number) => {
  const parts = deviceFormat().formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((found) => found.type === type)?.value);

  return Date.UTC(part("year"), part("month") - 1, part("day")) / DAY;
};

/**
 * Calendar days from today to the trial's last day: 0 on that day,
 * 1 the day before, and so on. A trial that ends at midnight has the day
 * before as its last.
 */
export const trialDaysLeft = (trialEndsAt: number, now: number) =>
  localDay(trialEndsAt - 1) - localDay(now);

/** The first instant after `now` on the device's next calendar day. */
export const nextLocalDay = (now: number) => {
  const today = localDay(now);
  let before = now;
  let after = now + LONGEST_DAY;

  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2);

    if (localDay(middle) === today) {
      before = middle;
    } else {
      after = middle;
    }
  }

  return after;
};
