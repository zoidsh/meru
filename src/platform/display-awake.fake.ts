import type { DisplayAwake } from "./display-awake.ts";

/** A blocker whose held ids a test reads. */
export const createFakeDisplayAwake = () => {
  const held = new Set<number>();
  let next = 0;

  const display: DisplayAwake = {
    start: () => {
      next += 1;
      held.add(next);

      return next;
    },
    stop: (id) => {
      held.delete(id);
    },
  };

  return { display, held: () => held.size };
};
