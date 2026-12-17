import { expect, test } from "bun:test";
import { isPermissionSuspended, isSuspended, resume, suspend } from "./suspended";

test("is suspended from suspend until resume", () => {
  expect(isSuspended()).toBe(false);
  suspend();
  expect(isSuspended()).toBe(true);
  suspend();
  expect(isSuspended()).toBe(true);
  resume();
  expect(isSuspended()).toBe(false);
});

test("refuses only the notifications permission, and only while suspended", () => {
  expect(isPermissionSuspended("notifications")).toBe(false);
  suspend();
  expect(isPermissionSuspended("notifications")).toBe(true);
  expect(isPermissionSuspended("clipboard-read")).toBe(false);
  resume();
  expect(isPermissionSuspended("notifications")).toBe(false);
});
