import { useLingui } from "@lingui/react/macro";
import { EllipsisVerticalIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { wholePoint } from "./context-menu.ts";
import { shellPlatform } from "./platform.ts";
import { shellCalls, useShellState } from "./sync.ts";
import { TitlebarButton } from "./titlebar-button.tsx";

/** Pops the menu up at the button's bottom left corner, or closes it. */
const toggleUnder = (button: HTMLButtonElement | null) => {
  const rectangle = button?.getBoundingClientRect();

  if (rectangle) {
    void shellCalls().toggleApplicationMenu(
      wholePoint(rectangle.left, rectangle.bottom)
    );
  }
};

/**
 * Main counts F10 and Alt taps in `applicationMenu`, and the button answers
 * each new count with the popup its click asks for, since only it knows
 * where it is drawn. Out of the tab order, as those keys reach it from
 * wherever focus is.
 */
const MenuButtonShown = () => {
  const { t } = useLingui();
  const button = useRef<HTMLButtonElement>(null);
  const requests = useShellState("applicationMenu")?.requests;
  const seen = useRef(requests);

  useEffect(() => {
    if (requests === undefined) {
      return;
    }

    // The count the shell first sees was asked for before it drew this.
    if (seen.current !== undefined && requests > seen.current) {
      toggleUnder(button.current);
    }

    seen.current = requests;
  }, [requests]);

  return (
    <TitlebarButton
      ref={button}
      tabIndex={-1}
      label={t({
        message: "Menu",
        comment:
          "Name and tooltip of the ⋮ button at the right end of the title bar on Windows and Linux, which opens Meru's menu in place of a menu bar",
      })}
      onClick={() => {
        toggleUnder(button.current);
      }}
    >
      <EllipsisVerticalIcon />
    </TitlebarButton>
  );
};

export const MenuButton = () =>
  shellPlatform() === "darwin" ? null : <MenuButtonShown />;
