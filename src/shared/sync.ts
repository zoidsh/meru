import { useSyncExternalStore } from "react";

import type { ContractBridge } from "#contract/contract.ts";
import { createContractSync } from "#contract/sync.ts";

/**
 * A renderer's slices of main's state and its calls, through the bridge its
 * preload exposes; the handshake starts at the first read.
 */
export const createRendererSync = <Calls, State extends { language: string }>(
  bridge: () => ContractBridge<Calls, State>,
  slices: readonly (keyof State & string)[]
) => {
  let connection: ReturnType<typeof createContractSync<State>> | undefined;

  const connect = () => {
    connection ??= createContractSync<State>(bridge(), slices);

    return connection;
  };

  return {
    /**
     * Shows the page in each language main names after the one it was
     * loaded in, every string at once.
     */
    followLanguage: (show: (language: string) => void) => {
      const { subscribe, read } = connect();

      subscribe(() => {
        const language = read("language");

        if (language !== undefined) {
          show(language);
        }
      });
    },
    /** A slice of main's state, or nothing until the first snapshot. */
    useSlice: <Name extends keyof State>(slice: Name) => {
      const { subscribe, read } = connect();

      return useSyncExternalStore(subscribe, () => read(slice));
    },
    calls: () => bridge().calls,
  };
};
