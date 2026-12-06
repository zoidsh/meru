import { cn } from "cn";
import { noop } from "es-toolkit";
import { useLayoutEffect, useRef, useState } from "react";
import type { DragEvent, KeyboardEvent } from "react";

/** Where a dragged row would land: above or below the row under the pointer. */
export interface Drop<Id extends string> {
  id: Id;
  before: boolean;
}

/** Whether a pointer at `clientY` over a row's box drops above it. */
export const dropsBefore = (
  clientY: number,
  box: { top: number; height: number }
) => clientY < box.top + box.height / 2;

/**
 * The place, counted from 0 in the order after the move, that dropping
 * `dragged` at `drop` takes it to; nothing for a drop on no row, of a row
 * that is gone, or onto the place it holds.
 */
export const dropIndex = <Id extends string>(
  ids: readonly Id[],
  dragged: Id | undefined,
  drop: Drop<Id> | undefined
) => {
  const from = dragged === undefined ? -1 : ids.indexOf(dragged);
  const target = drop ? ids.indexOf(drop.id) : -1;

  if (from === -1 || target === -1 || !drop) {
    return;
  }

  const to = target + (drop.before ? 0 : 1);
  const toIndex = from < to ? to - 1 : to;

  return toIndex === from ? undefined : toIndex;
};

/** Whether moving the row at `from` to `toIndex` changes the order. */
export const movesTo = (count: number, from: number, toIndex: number) =>
  from !== -1 && toIndex >= 0 && toIndex < count && toIndex !== from;

/**
 * A list's reorder by a handle before each row: dragged, or focused and
 * moved one place by the up and down arrows. The handle keeps focus as its
 * row moves, and each move is announced once main has made it.
 */
export const useReorder = <Id extends string>({
  ids,
  move,
  announcement,
}: {
  ids: readonly Id[];
  /** Moves the row to `toIndex`, counted from 0 in the order after it. */
  move: (id: Id, toIndex: number) => Promise<unknown>;
  /** What a screen reader hears once the row is at `toIndex`. */
  announcement: (id: Id, toIndex: number) => string;
}) => {
  const [announced, setAnnounced] = useState("");
  const [dragged, setDragged] = useState<Id>();
  const [draggable, setDraggable] = useState<Id>();
  const [drop, setDrop] = useState<Drop<Id>>();
  const handles = useRef(new Map<Id, HTMLButtonElement>());
  // A row moved while its handle has focus is put back in the DOM, which
  // drops the focus.
  const refocus = useRef<{ id: Id; toIndex: number }>(undefined);

  // In the commit itself: a dialog puts focus back on itself a microtask
  // after the focused element leaves, ahead of a passive effect.
  useLayoutEffect(() => {
    const moved = refocus.current;

    if (moved && ids[moved.toIndex] === moved.id) {
      const handle = handles.current.get(moved.id);

      handle?.focus();
      // A handle whose row stayed put while the others moved keeps its focus,
      // and focusing it again scrolls nothing.
      handle?.scrollIntoView({ block: "nearest" });
      refocus.current = undefined;
    }
  }, [ids]);

  const moveTo = (id: Id, toIndex: number) => {
    if (!movesTo(ids.length, ids.indexOf(id), toIndex)) {
      return;
    }

    const said = announcement(id, toIndex);

    refocus.current =
      document.activeElement === handles.current.get(id)
        ? { id, toIndex }
        : undefined;
    move(id, toIndex)
      .then(() => setAnnounced(said))
      .catch(noop);
  };

  const endDrag = () => {
    setDragged(undefined);
    setDraggable(undefined);
    setDrop(undefined);
  };

  return {
    /** For the list's polite live region. */
    announcement: announced,
    /** Whether a drag is running, so Escape ends it rather than the dialog. */
    dragging: dragged !== undefined,
    /** The row's handle, while it shows. */
    handleOf: (id: Id) => handles.current.get(id),
    /** Spread on the row, which a dragged handle drops on. */
    row: (id: Id) => ({
      draggable: draggable === id,
      onDragStart: (event: DragEvent<HTMLElement>) => {
        setDragged(id);
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", id);
      },
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (dragged === undefined) {
          return;
        }

        event.preventDefault();

        const before = dropsBefore(
          event.clientY,
          event.currentTarget.getBoundingClientRect()
        );

        if (drop?.id !== id || drop.before !== before) {
          setDrop({ id, before });
        }
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        event.preventDefault();

        const toIndex = dropIndex(ids, dragged, drop);

        if (dragged !== undefined && toIndex !== undefined) {
          moveTo(dragged, toIndex);
        }

        endDrag();
      },
      onDragEnd: endDrag,
      className: cn(
        dragged === id && "opacity-50",
        drop?.id === id &&
          (drop.before
            ? "shadow-[0_-2px_0_var(--foreground)]"
            : "shadow-[0_2px_0_var(--foreground)]")
      ),
    }),
    /** Spread on the row's handle. */
    handle: (id: Id) => ({
      ref: (element: HTMLButtonElement | null) => {
        if (element) {
          handles.current.set(id, element);
        } else {
          handles.current.delete(id);
        }
      },
      onPointerDown: () => {
        setDraggable(id);
      },
      // A press that never becomes a drag would otherwise leave the whole
      // row draggable.
      onPointerUp: () => {
        setDraggable(undefined);
      },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
          return;
        }

        event.preventDefault();
        moveTo(id, ids.indexOf(id) + (event.key === "ArrowUp" ? -1 : 1));
      },
    }),
  };
};
