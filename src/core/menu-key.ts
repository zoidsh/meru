/**
 * What a key or a press in a web contents says, as Electron's
 * `before-input-event` and `input-event` give it.
 */
export interface MenuKeyInput {
  type: string;
  key?: string;
  control?: boolean;
  shift?: boolean;
  meta?: boolean;
  isAutoRepeat?: boolean;
  isComposing?: boolean;
}

/** Whether Alt is down with nothing else having happened since its press. */
export type MenuKeyState = "idle" | "alt-alone";

/**
 * Windows and Linux open an application menu with F10, or with a tap of
 * Alt on its own. The tap counts only with nothing between its press and
 * release, so Alt+Tab, Alt with a letter, Alt held over a click and the
 * Ctrl+Alt that AltGr sends on Windows all pass untouched.
 */
export const readMenuKey = (
  state: MenuKeyState,
  input: MenuKeyInput
): { state: MenuKeyState; opens: boolean } => {
  // An input method's keys belong to the text being composed.
  if (input.type === "mouseDown" || input.isComposing) {
    return { state: "idle", opens: false };
  }

  const unmodified = !input.control && !input.shift && !input.meta;

  if (input.type === "keyDown") {
    // Shift+F10 is the context menu's key; a repeat is still the one press.
    if (input.key === "F10" && unmodified) {
      return { state: "idle", opens: !input.isAutoRepeat };
    }

    return {
      state:
        input.key === "Alt" && unmodified && !input.isAutoRepeat
          ? "alt-alone"
          : "idle",
      opens: false,
    };
  }

  if (input.type === "keyUp") {
    return {
      state: "idle",
      opens: state === "alt-alone" && input.key === "Alt",
    };
  }

  return { state, opens: false };
};
