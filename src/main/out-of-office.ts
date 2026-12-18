import type { TabKey } from "#core/tabs.ts";

/**
 * Which profiles' Gmail shows its out-of-office banner, as each page last
 * said, in memory alone. The contract tells `false` as it forgets a page,
 * which a signed-out account's does as Gmail sends it to sign-in.
 */
export const createOutOfOffice = () => {
  /** Each profile out of office, with the view whose page said so. */
  const away = new Map<string, number>();
  const listeners = new Set<() => void>();

  const tell = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  return {
    report: (webContentsId: number, key: TabKey, on: boolean) => {
      const held = away.get(key.profileId);

      if (on && held !== webContentsId) {
        away.set(key.profileId, webContentsId);
        tell();
      } else if (!on && held === webContentsId) {
        away.delete(key.profileId);
        tell();
      }
    },
    isOutOfOffice: (profileId: string) => away.has(profileId),
    onChange: (listener: () => void) => {
      listeners.add(listener);
    },
  };
};

export type OutOfOffice = ReturnType<typeof createOutOfOffice>;
