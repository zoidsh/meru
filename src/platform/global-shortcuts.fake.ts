import type { GlobalShortcuts } from "./global-shortcuts.ts";

/** Keys a test presses; `refused` are the ones another app holds. */
export const createFakeGlobalShortcuts = (refused: readonly string[] = []) => {
  const held = new Map<string, () => void>();

  const shortcuts: GlobalShortcuts = {
    register: (accelerator, listener) => {
      if (refused.includes(accelerator)) {
        return false;
      }

      held.set(accelerator, listener);

      return true;
    },
    unregister: (accelerator) => {
      held.delete(accelerator);
    },
  };

  return {
    shortcuts,
    held: () => [...held.keys()],
    press: (accelerator: string) => {
      held.get(accelerator)?.();
    },
  };
};
