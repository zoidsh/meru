import { useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { GripVerticalIcon, XIcon } from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";

import type { SettingsState } from "#contract/settings.ts";
import { APPS } from "#core/apps.ts";
import { AppIcon } from "#shared/app-icon.tsx";
import { Button } from "#ui/button.tsx";
import { FieldDescription, FieldGroup, FieldSeparator } from "#ui/field.tsx";
import { ScrollArea } from "#ui/scroll-area.tsx";

import { ListDialog } from "./list-dialog.tsx";
import { useReorder } from "./reorder.ts";
import { settingsCalls } from "./sync.ts";

type ListedProfile = SettingsState["profiles"][number];

const NAMES = new Map<string, string>(APPS.map((app) => [app.id, app.name]));

/**
 * Bookmarks' Manage… and its dialog: each bookmark with its app's icon,
 * title and app, removed by Remove or moved by the handle before it.
 */
export const BookmarksDialog = ({
  profile,
  pro,
  describedBy,
  heading,
  description,
}: {
  profile: ListedProfile;
  pro: boolean;
  describedBy: string;
  heading: string;
  description: string;
}) => {
  const { t } = useLingui();
  const marks = profile.bookmarks;
  const many = marks.length > 1;
  const titleId = useId();
  const helpId = useId();
  const removes = useRef(new Map<string, HTMLButtonElement>());
  const empty = useRef<HTMLParagraphElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  // The bookmark removed, and the one whose Remove takes focus once the list
  // without it shows, `null` for the empty line.
  const focusNext = useRef<{ removed: string; next: string | null }>(undefined);
  const shownTitle = (mark: (typeof marks)[number]) =>
    mark.title.trim() || (NAMES.get(mark.app) ?? "");
  const reorder = useReorder({
    ids: marks.map((mark) => mark.id),
    move: (bookmarkId, toIndex) =>
      settingsCalls().moveBookmark({
        profileId: profile.id,
        bookmarkId,
        toIndex,
      }),
    announcement: (bookmarkId, toIndex) => {
      const mark = marks.find((candidate) => candidate.id === bookmarkId);
      const title = mark ? shownTitle(mark) : "";
      const place = toIndex + 1;
      const count = marks.length;

      return t({
        message: `${title} is now ${place} of ${count} in your bookmarks.`,
        comment:
          "Read by screen readers after a bookmark is moved in Settings' Bookmarks dialog; {place} is its new place from 1 and {count} how many bookmarks there are; {title} is the page's title",
      });
    },
  });

  // In the commit itself: a dialog puts focus back on itself a microtask
  // after the focused element leaves, ahead of a passive effect.
  useLayoutEffect(() => {
    const target = focusNext.current;

    if (!target || marks.some((mark) => mark.id === target.removed)) {
      return;
    }

    const element =
      target.next === null ? empty.current : removes.current.get(target.next);

    if (element) {
      focusNext.current = undefined;
      element.focus();
    }
  }, [marks]);

  const remove = (index: number) => {
    const mark = marks[index];

    if (!mark) {
      return;
    }

    focusNext.current = {
      removed: mark.id,
      next: (marks[index + 1] ?? marks[index - 1])?.id ?? null,
    };
    settingsCalls()
      .removeBookmark({ profileId: profile.id, bookmarkId: mark.id })
      .catch(() => {
        // The list stays, so a later change must not move focus.
        focusNext.current = undefined;
      });
  };

  const [first] = marks;

  return (
    <ListDialog
      name={t({
        message: "Manage bookmarks",
        comment:
          "Accessible name of the Manage… button in a profile's Bookmarks card in Settings, which opens the list of its bookmarks",
      })}
      describedBy={describedBy}
      pro={pro}
      dragging={reorder.dragging}
      title={heading}
      titleId={titleId}
      description={description}
      initialFocus={() =>
        (first &&
          (many
            ? reorder.handleOf(first.id)
            : removes.current.get(first.id))) ??
        done.current
      }
      doneRef={done}
    >
      {marks.length > 0 ? (
        <ScrollArea className="[&>[data-slot=scroll-area-viewport]]:max-h-72">
          <FieldGroup aria-labelledby={titleId} className="py-px pr-3 pl-px">
            {marks.flatMap((mark, index) => {
              const row = reorder.row(mark.id);
              const title = shownTitle(mark);
              const removeName = t({
                message: `Remove ${title}`,
                comment:
                  "Accessible name and tooltip of the button on a bookmark's row in Settings that deletes the bookmark; {title} is the bookmarked page's title",
              });

              return [
                ...(index > 0
                  ? [<FieldSeparator key={`separator:${mark.id}`} />]
                  : []),
                // The row is where a dragged handle drops, and the handle
                // moves it by keyboard too.
                // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
                <div
                  key={mark.id}
                  {...row}
                  className={cn(
                    "flex items-center gap-2 rounded-lg",
                    row.className
                  )}
                >
                  {many && (
                    <Button
                      {...reorder.handle(mark.id)}
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t({
                        message: `Move ${title}`,
                        comment:
                          "Accessible name of the handle before a bookmark in Settings' Bookmarks dialog, which moves it by dragging or the up and down arrows; {title} is the bookmarked page's title",
                      })}
                      aria-describedby={helpId}
                      className="cursor-grab text-muted-foreground"
                    >
                      <GripVerticalIcon />
                    </Button>
                  )}
                  <AppIcon app={mark.app} aria-hidden className="size-4" />
                  <span className="min-w-0 flex-1 truncate" title={title}>
                    {title}
                  </span>
                  <span className="shrink-0 text-muted-foreground">
                    {NAMES.get(mark.app)}
                  </span>
                  <Button
                    ref={(element) => {
                      if (element) {
                        removes.current.set(mark.id, element);
                      } else {
                        removes.current.delete(mark.id);
                      }
                    }}
                    variant="ghost"
                    size="icon-sm"
                    aria-label={removeName}
                    title={removeName}
                    onClick={(event) => {
                      // The next row moves under the pointer, so a
                      // double-click would remove it too; a key press has a
                      // detail of 0.
                      if (event.detail <= 1) {
                        remove(index);
                      }
                    }}
                  >
                    <XIcon />
                  </Button>
                </div>,
              ];
            })}
          </FieldGroup>
        </ScrollArea>
      ) : (
        // Takes focus once the last bookmark is removed, so it stays inside.
        <FieldDescription ref={empty} tabIndex={-1} className="outline-none">
          {t({
            message: "You haven't bookmarked any pages yet.",
            comment:
              "Shown in the Bookmarks card on a profile's page in Settings, and in its dialog, while the profile has no bookmarks",
          })}
        </FieldDescription>
      )}
      {many && (
        <FieldDescription id={helpId}>
          {t({
            message: "Drag to reorder.",
            context: "bookmarks",
            comment:
              "Shown under the list in Settings' Bookmarks dialog while it has two or more bookmarks; the handle before each also moves it with the up and down arrows",
          })}
        </FieldDescription>
      )}
      <output className="sr-only">{reorder.announcement}</output>
    </ListDialog>
  );
};
