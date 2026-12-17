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
