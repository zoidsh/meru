import { useLingui } from "@lingui/react/macro";
import { useId, useState } from "react";
import type { ReactNode, Ref } from "react";

import { Button } from "#ui/button.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#ui/dialog.tsx";

import { ProBadge } from "./pro-badge.tsx";

/**
 * A profile's list card's Manage… and the dialog it opens, titled and
 * described as the card, with Done in its footer; on the free version
 * Manage… is disabled with the Meru Pro badge beside it. Escape in a field
 * or during a drag is the field's or the drag's, so it keeps the dialog
 * open.
 */
export const ListDialog = ({
  name,
  describedBy,
  pro,
  dragging,
  title,
  titleId,
  description,
  initialFocus,
  onOpen,
  doneRef,
  children,
}: {
  /** Manage…'s accessible name. */
  name: string;
  describedBy: string;
  pro: boolean;
  /** Whether a row is being dragged. */
  dragging: boolean;
  title: string;
  titleId: string;
  description: string;
  initialFocus: () => HTMLElement | null | undefined;
  /** As it opens, to start from nothing being edited. */
  onOpen?: () => void;
  doneRef?: Ref<HTMLButtonElement>;
  children: ReactNode;
}) => {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const triggerId = useId();

  return (
    <div className="flex items-center gap-2">
      <Dialog
        open={open}
        onOpenChange={(next, details) => {
          if (
            !next &&
            details.reason === "escape-key" &&
            (dragging || details.event.target instanceof HTMLInputElement)
          ) {
            details.cancel();

            return;
          }

          if (next) {
            onOpen?.();
          }

          setOpen(next);
        }}
      >
        <DialogTrigger
          id={triggerId}
          disabled={pro}
          aria-label={name}
          aria-describedby={describedBy}
          render={<Button variant="outline" size="sm" />}
        >
          {t({
            message: "Manage…",
            comment:
              "Button of a profile's Saved searches or Bookmarks card in Settings that opens the list in a dialog",
          })}
        </DialogTrigger>
        <DialogContent
          showCloseButton={false}
          className="sm:max-w-lg"
          initialFocus={initialFocus}
        >
          <DialogHeader>
            <DialogTitle id={titleId}>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {children}
          <DialogFooter>
            <DialogClose render={<Button ref={doneRef} />}>
              {t({
                message: "Done",
                comment:
                  "Button that closes the Saved searches or Bookmarks dialog of a profile in Settings",
              })}
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {pro && <ProBadge labelledBy={triggerId} />}
    </div>
  );
};
