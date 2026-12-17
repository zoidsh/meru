import type { Power } from "./power.ts";

/** A system whose power events a test raises, its listeners called in the order added. */
export const createFakePower = () => {
  const suspends: (() => void)[] = [];
  const resumes: (() => void)[] = [];

  const power: Power = {
    onSuspend: (listener) => {
      suspends.push(listener);
    },
    onResume: (listener) => {
      resumes.push(listener);
    },
  };

  return {
    power,
    suspend: () => {
      for (const listener of suspends) {
        listener();
      }
    },
    resume: () => {
      for (const listener of resumes) {
        listener();
      }
    },
  };
};
