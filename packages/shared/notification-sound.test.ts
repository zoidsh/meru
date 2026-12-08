import { describe, expect, test } from "bun:test";
import { isSoundRequestStale } from "./notification-sound";

describe("isSoundRequestStale", () => {
  test("plays a request that arrives within a second", () => {
    expect(isSoundRequestStale(10_000, 10_000)).toBe(false);
    expect(isSoundRequestStale(10_000, 11_000)).toBe(false);
  });

  test("drops a request that arrives over a second late", () => {
    expect(isSoundRequestStale(10_000, 11_001)).toBe(true);
    expect(isSoundRequestStale(10_000, 10_000 + 8 * 60 * 60 * 1000)).toBe(true);
  });

  test("drops a request stamped over a second ahead, as after the clock was set back", () => {
    expect(isSoundRequestStale(12_001, 11_000)).toBe(true);
  });
});
