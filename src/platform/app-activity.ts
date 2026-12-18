import { app } from "electron";

/** Whether Meru is the app in front, as macOS tells it. */
export interface AppActivity {
  /** Always true off macOS, where the system tells no such thing. */
  isActive: () => boolean;
}

export const createAppActivity = (): AppActivity => ({
  isActive: () => process.platform !== "darwin" || app.isActive(),
});

/**
 * The end-to-end build's activity, since under the background flag the app
 * on macOS can never become active. A test sets `meruTestAppActive` on the
 * main process's global to `false` for Meru behind another app; any other
 * value reads as in front, as focus counts the never-activated window.
 */
export const createCapturedAppActivity = (): AppActivity => {
  Reflect.set(globalThis, "meruTestAppActive", true);

  return {
    isActive: () => Reflect.get(globalThis, "meruTestAppActive") !== false,
  };
};
