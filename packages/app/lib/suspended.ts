let suspended = false;

export function suspend() {
  suspended = true;
}

export function resume() {
  suspended = false;
}

export function isSuspended() {
  return suspended;
}

// Chromium shows a page's own notifications without asking main, so the
// permission is where they are stopped.
export function isPermissionSuspended(permission: string) {
  return suspended && permission === "notifications";
}
