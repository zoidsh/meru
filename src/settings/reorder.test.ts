import { describe, expect, it } from "vitest";

import { dropIndex, dropsBefore, movesTo } from "./reorder.ts";

const ids = ["a", "b", "c", "d"] as const;

describe(dropsBefore, () => {
  const box = { top: 100, height: 40 };

  it("drops above a row from its top half and below it from its lower half", () => {
    expect(dropsBefore(100, box)).toBeTruthy();
    expect(dropsBefore(119, box)).toBeTruthy();
    expect(dropsBefore(120, box)).toBeFalsy();
    expect(dropsBefore(139, box)).toBeFalsy();
  });
});

describe(dropIndex, () => {
  it("takes a row dropped above another to that row's place", () => {
    expect(dropIndex(ids, "d", { id: "a", before: true })).toBe(0);
    expect(dropIndex(ids, "a", { id: "c", before: true })).toBe(1);
  });

  it("takes a row dropped below another to the place after it", () => {
    expect(dropIndex(ids, "a", { id: "d", before: false })).toBe(3);
    expect(dropIndex(ids, "d", { id: "a", before: false })).toBe(1);
    expect(dropIndex(ids, "a", { id: "b", before: false })).toBe(1);
  });

  it("makes no move for a drop onto the place the row holds", () => {
    expect(dropIndex(ids, "b", { id: "b", before: true })).toBeUndefined();
    expect(dropIndex(ids, "b", { id: "a", before: false })).toBeUndefined();
    expect(dropIndex(ids, "b", { id: "c", before: true })).toBeUndefined();
  });

  it("makes no move for a drop outside the list, of a row that is gone, or with no drag", () => {
    expect(dropIndex(ids, "a", undefined)).toBeUndefined();
    expect(
      dropIndex(ids, "a", { id: "x" as "a", before: true })
    ).toBeUndefined();
    expect(
      dropIndex(ids, "x" as "a", { id: "c", before: true })
    ).toBeUndefined();
    expect(
      dropIndex(ids, undefined, { id: "c", before: true })
    ).toBeUndefined();
  });
});

describe(movesTo, () => {
  it("moves by the arrows within the list, never past either end", () => {
    expect(movesTo(4, 0, 1)).toBeTruthy();
    expect(movesTo(4, 3, 2)).toBeTruthy();
    expect(movesTo(4, 0, -1)).toBeFalsy();
    expect(movesTo(4, 3, 4)).toBeFalsy();
  });

  it("makes no move to the place a row holds, or of a row that is gone", () => {
    expect(movesTo(4, 2, 2)).toBeFalsy();
    expect(movesTo(4, -1, 0)).toBeFalsy();
  });
});
