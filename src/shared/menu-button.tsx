import { useLingui } from "@lingui/react/macro";
import { EllipsisVerticalIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef } from "react";
import type { RefObject } from "react";

import { wholePoint } from "#core/context-menu.ts";
import type { MenuPoint } from "#core/context-menu.ts";
import { Button } from "#ui/button.tsx";

/** The point under a menu button, its bottom left corner, a menu opens at. */
export const pointUnder = (button: HTMLElement | null) => {
  const rectangle = button?.getBoundingClientRect();

  return rectangle && wholePoint(rectangle.left, rectangle.bottom);
};

/**
 * Opens a window's menu under its button each time main's count of F10 and
 * Alt taps for it rises, as a click on the button would. The count the page
 * first sees was asked for before it drew the button, so it opens nothing.
 */
export const useMenuRequests = (
  requests: number | undefined,
  button: RefObject<HTMLElement | null>,
  open: (at: MenuPoint) => void
) => {
  const seen = useRef(requests);
  const openUnder = useEffectEvent(() => {
    const at = pointUnder(button.current);

    if (at) {
      open(at);
    }
  });

  useEffect(() => {
    if (requests === undefined) {
      return;
    }

    if (seen.current !== undefined && requests > seen.current) {
      openUnder();
    }

    seen.current = requests;
  }, [requests]);
};

/**
 * The ⋮ button at a title bar's right end on Windows and Linux, which have
 * no menu bar: it pops the application menu up under itself, as F10 and a
 * tap of Alt do through `requests`. Not a tab stop: those keys are the
 * keyboard's way in, as anywhere else on those platforms.
 */
export const MenuButton = ({
  requests,
  toggle,
}: {
  /** Main's count of the keys' asks for the window's menu. */
  requests: number | undefined;
  /** Pops the menu up at `at`, or closes it if it is open. */
  toggle: (at: MenuPoint) => void;
}) => {
  const { t } = useLingui();
  const button = useRef<HTMLButtonElement>(null);
  const label = t({
    message: "Menu",
    comment:
      "Name and tooltip of the ⋮ button at the right end of the title bar on Windows and Linux, which opens Meru's menu in place of a menu bar",
  });

  useMenuRequests(requests, button, toggle);

  return (
    <Button
      ref={button}
      variant="ghost"
      size="icon-sm"
      tabIndex={-1}
      // The title alone names it, as the titlebar's other buttons whose
      // tooltip is their name.
      title={label}
      onClick={() => {
        const at = pointUnder(button.current);

        if (at) {
          toggle(at);
        }
      }}
      className="text-muted-foreground [app-region:no-drag]"
    >
      <EllipsisVerticalIcon />
    </Button>
  );
};
