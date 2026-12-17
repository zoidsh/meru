import { MenuButton as SharedMenuButton } from "#shared/menu-button.tsx";

import { shellPlatform } from "./platform.ts";
import { shellCalls, useShellState } from "./sync.ts";

/** The main window's application menu, off macOS, where no menu bar shows. */
export const MenuButton = () => {
  const requests = useShellState("applicationMenu")?.requests;

  return shellPlatform() === "darwin" ? null : (
    <SharedMenuButton
      requests={requests}
      toggle={(at) => {
        void shellCalls().toggleApplicationMenu(at);
      }}
    />
  );
};
