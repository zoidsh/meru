import { expect, test } from "bun:test";
import { isSuspended, resume, suspend } from "./suspended";

test("is suspended from suspend until resume", () => {
  expect(isSuspended()).toBe(false);
  suspend();
  expect(isSuspended()).toBe(true);
  suspend();
  expect(isSuspended()).toBe(true);
  resume();
  expect(isSuspended()).toBe(false);
});
