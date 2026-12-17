import { powerMonitor } from "electron";

export interface Power {
  /** Called each time the system is about to sleep. */
  onSuspend: (listener: () => void) => void;
  /** Called each time the system wakes from sleep. */
  onResume: (listener: () => void) => void;
}

export const createPower = (): Power => ({
  onSuspend: (listener) => {
    powerMonitor.on("suspend", listener);
  },
  onResume: (listener) => {
    powerMonitor.on("resume", listener);
  },
});
