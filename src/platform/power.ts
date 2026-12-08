import { powerMonitor } from "electron";

export interface Power {
  /** Called each time the system is about to sleep. */
  onSuspend: (listener: () => void) => void;
  /** Called each time the system wakes from sleep. */
  onResume: (listener: () => void) => void;
  /** How long the system has had no input, in whole seconds. */
  idleSeconds: () => number;
}

export const createPower = (): Power => ({
  onSuspend: (listener) => {
    powerMonitor.on("suspend", listener);
  },
  onResume: (listener) => {
    powerMonitor.on("resume", listener);
  },
  idleSeconds: () => powerMonitor.getSystemIdleTime(),
});
