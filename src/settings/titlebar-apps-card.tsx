import { useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { noop } from "es-toolkit";
import { GripVerticalIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { DragEvent, KeyboardEvent, RefObject } from "react";

import type { SettingsState } from "#contract/settings.ts";
import { APPS } from "#core/apps.ts";
import { TITLEBAR_APP_IDS } from "#core/titlebar-apps.ts";
import type { TitlebarAppId } from "#core/titlebar-apps.ts";
import { AppIcon } from "#shared/app-icon.tsx";
import { Button } from "#ui/button.tsx";
import { FieldDescription } from "#ui/field.tsx";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "#ui/item.tsx";

import { ProBadge, useNeedsPro } from "./pro-badge.tsx";
import { SettingGroup } from "./setting-group.tsx";
import { settingsCalls } from "./sync.ts";

type ListedProfile = SettingsState["profiles"][number];

interface Drop {
  appId: TitlebarAppId;
  before: boolean;
}

/** Where focus goes once the render it waits for is done. */
type FocusTarget = { removeOf: TitlebarAppId } | { addOf: TitlebarAppId };

const nameOf = (appId: TitlebarAppId) =>
  APPS.find((app) => app.id === appId)?.name ?? appId;

/**
 * A profile's Google app buttons, in their order, each moved by the handle
 * before it and taken out by Remove; the apps it can add under them.
 */
export const TitlebarAppsCard = ({ profile }: { profile: ListedProfile }) => {
  const { t } = useLingui();
  const apps = profile.titlebarApps;
  const pro = useNeedsPro().capability("workspaceApps");
  const helpId = useId();
  const headingId = useId();
  const [announcement, setAnnouncement] = useState("");
  const [dragged, setDragged] = useState<TitlebarAppId>();
  const [draggable, setDraggable] = useState<TitlebarAppId>();
  const [drop, setDrop] = useState<Drop>();
  const focusNext = useRef<FocusTarget>(undefined);
  const grips = useRef(new Map<TitlebarAppId, HTMLButtonElement>());
  const removes = useRef(new Map<TitlebarAppId, HTMLButtonElement>());
  const adds = useRef(new Map<TitlebarAppId, HTMLButtonElement>());
  // A row moved while its handle has focus is put back in the DOM, which
  // drops the focus.
  const refocus = useRef<{ appId: TitlebarAppId; toIndex: number }>(undefined);
  const offered = TITLEBAR_APP_IDS.filter((appId) => !apps.includes(appId));
  const many = apps.length > 1;
  const calls = settingsCalls();

  useEffect(() => {
    const moved = refocus.current;

    if (moved && apps[moved.toIndex] === moved.appId) {
      grips.current.get(moved.appId)?.focus();
      refocus.current = undefined;
    }
  }, [apps]);

  const elementOf = (target: FocusTarget) =>
    "removeOf" in target
      ? removes.current.get(target.removeOf)
      : adds.current.get(target.addOf);

  // The target may show only once the list main sends next does, which
  // its button's ref then finds.
  const focusOn = (target: FocusTarget) => {
    const element = elementOf(target);

    if (element) {
      element.focus();
      focusNext.current = undefined;
    } else {
      focusNext.current = target;
    }
  };

  const track = (
    elements: RefObject<Map<TitlebarAppId, HTMLButtonElement>>,
    appId: TitlebarAppId,
    element: HTMLButtonElement | null
  ) => {
    if (!element) {
      elements.current.delete(appId);

      return;
    }

    elements.current.set(appId, element);

    const pending = focusNext.current;

    if (pending && elementOf(pending) === element) {
      focusNext.current = undefined;
      element.focus();
    }
  };

  const add = (appId: TitlebarAppId, index: number) => {
    const next = offered[index + 1];

    focusOn(next ? { addOf: next } : { removeOf: appId });
    calls.addTitlebarApp({ profileId: profile.id, appId }).catch(noop);
  };

  const remove = (appId: TitlebarAppId, index: number) => {
    const next = apps[index + 1] ?? apps[index - 1];
    // The removed app is offered again, in its place in `APPS`.
    const firstAdd =
      TITLEBAR_APP_IDS.find((id) => id === appId || offered.includes(id)) ??
      appId;

    focusOn(next ? { removeOf: next } : { addOf: firstAdd });
    calls.removeTitlebarApp({ profileId: profile.id, appId }).catch(noop);
  };

  const move = (appId: TitlebarAppId, toIndex: number) => {
    if (toIndex < 0 || toIndex >= apps.length || apps[toIndex] === appId) {
      return;
    }

    const app = nameOf(appId);
    const place = toIndex + 1;
    const count = apps.length;
    const moved = t({
      message: `${app} is now ${place} of ${count}.`,
      comment:
        "Read by screen readers after a Google app is moved in the Google app buttons card; {place} is its new place from 1 and {count} how many apps the list has",
    });

    refocus.current =
      document.activeElement === grips.current.get(appId)
        ? { appId, toIndex }
        : undefined;
    calls
      .moveTitlebarApp({ profileId: profile.id, appId, toIndex })
      .then(() => setAnnouncement(moved))
      .catch(noop);
  };

  const onGripKey = (
    event: KeyboardEvent<HTMLButtonElement>,
    appId: TitlebarAppId,
    index: number
  ) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
      return;
    }

    event.preventDefault();
    move(appId, index + (event.key === "ArrowUp" ? -1 : 1));
  };

  const endDrag = () => {
    setDragged(undefined);
    setDraggable(undefined);
    setDrop(undefined);
  };

  const onDragOver = (
    event: DragEvent<HTMLDivElement>,
    appId: TitlebarAppId
  ) => {
    if (dragged === undefined) {
      return;
    }

    event.preventDefault();

    const box = event.currentTarget.getBoundingClientRect();
    const before = event.clientY < box.top + box.height / 2;

    if (drop?.appId !== appId || drop.before !== before) {
      setDrop({ appId, before });
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();

    const from = dragged === undefined ? -1 : apps.indexOf(dragged);
    const target = drop ? apps.indexOf(drop.appId) : -1;

    if (dragged !== undefined && from !== -1 && target !== -1 && drop) {
      const to = target + (drop.before ? 0 : 1);

      move(dragged, from < to ? to - 1 : to);
    }

    endDrag();
  };

  const title = t({
    message: "Google app buttons",
    comment:
      "Title of the card on a profile's page in Settings listing the Google apps that open with one click from the title bar or the sidebar, and of the group on the Appearance page that sets how they show",
  });

  return (
    <SettingGroup
      title={title}
      description={t({
        message: "Choose the Google apps you want to open with one click.",
        comment:
          "Description of the Google app buttons card on a profile's page in Settings",
      })}
    >
      <div className="flex flex-col gap-4">
        {apps.length > 0 ? (
          <div className="flex flex-col gap-2">
            <ItemGroup aria-label={title}>
              {apps.map((appId, index) => {
                const app = nameOf(appId);
                const removeName = t({
                  message: `Remove ${app}`,
                  comment:
                    "Tooltip and accessible name of the button that takes a Google app out of the profile's Google app buttons in Settings; {app} is the app's name",
                });

                return (
                  // The row is where a dragged handle drops, and the handle
                  // moves it by keyboard too. Item Group is a `role="list"`
                  // div, so the row is no `li`.
                  // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
                  <div
                    key={appId}
                    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                    role="listitem"
                    draggable={draggable === appId}
                    onDragStart={(event) => {
                      setDragged(appId);
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", appId);
                    }}
                    onDragOver={(event) => {
                      onDragOver(event, appId);
                    }}
                    onDrop={onDrop}
                    onDragEnd={endDrag}
                    className={cn(
                      "flex items-center gap-1 rounded-lg",
                      dragged === appId && "opacity-50",
                      drop?.appId === appId &&
                        (drop.before
                          ? "shadow-[0_-2px_0_var(--foreground)]"
                          : "shadow-[0_2px_0_var(--foreground)]")
                    )}
                  >
                    {many && (
                      <Button
                        ref={(element) => {
                          if (element) {
                            grips.current.set(appId, element);
                          } else {
                            grips.current.delete(appId);
                          }
                        }}
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t({
                          message: `Move ${app}`,
                          comment:
                            "Accessible name of the handle before a Google app in the Google app buttons card in Settings, which moves it by dragging or the up and down arrows; {app} is the app's name",
                        })}
                        aria-describedby={helpId}
                        onPointerDown={() => {
                          setDraggable(appId);
                        }}
                        // A press that never becomes a drag would otherwise
                        // leave the whole row draggable.
                        onPointerUp={() => {
                          setDraggable(undefined);
                        }}
                        onKeyDown={(event) => {
                          onGripKey(event, appId, index);
                        }}
                        className="cursor-grab text-muted-foreground"
                      >
                        <GripVerticalIcon />
                      </Button>
                    )}
                    <Item size="sm" className="min-w-0 flex-1">
                      <ItemMedia>
                        <AppIcon app={appId} aria-hidden className="size-4" />
                      </ItemMedia>
                      <ItemContent className="min-w-0">
                        <ItemTitle className="max-w-full">{app}</ItemTitle>
                      </ItemContent>
                      <ItemActions>
                        <Button
                          ref={(element) => {
                            track(removes, appId, element);
                          }}
                          variant="ghost"
                          size="icon-sm"
                          title={removeName}
                          aria-label={removeName}
                          onClick={(event) => {
                            // The next row moves under the pointer, so a
                            // double-click would remove it too; a key press
                            // has a detail of 0.
                            if (event.detail <= 1) {
                              remove(appId, index);
                            }
                          }}
                        >
                          <XIcon />
                        </Button>
                      </ItemActions>
                    </Item>
                  </div>
                );
              })}
            </ItemGroup>
            {many && (
              <FieldDescription id={helpId}>
                {t({
                  message: "Drag to reorder.",
                  context: "Google app buttons",
                  comment:
                    "Line under the list of Google app buttons in Settings; each row has a handle to drag, which the up and down arrow keys also move",
                })}
              </FieldDescription>
            )}
          </div>
        ) : (
          <FieldDescription>
            {t({
              message: "You haven't added any Google apps yet.",
              comment:
                "Shown in the Google app buttons card on a profile's page in Settings while it has none",
            })}
          </FieldDescription>
        )}
        {offered.length > 0 && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <h2
                id={headingId}
                className="text-sm font-medium text-muted-foreground"
              >
                {t({
                  message: "Add a Google app",
                  comment:
                    "Heading over the Google apps that can be added to the profile's Google app buttons in Settings",
                })}
              </h2>
              {pro && <ProBadge labelledBy={headingId} />}
            </div>
            <div className="flex flex-wrap gap-2">
              {offered.map((appId, index) => {
                const app = nameOf(appId);

                return (
                  <Button
                    key={appId}
                    ref={(element) => {
                      track(adds, appId, element);
                    }}
                    variant="outline"
                    size="xs"
                    disabled={pro}
                    aria-label={t({
                      message: `Add ${app}`,
                      comment:
                        "Accessible name of the button that adds a Google app to the profile's Google app buttons in Settings; {app} is the app's name",
                    })}
                    onClick={() => {
                      add(appId, index);
                    }}
                  >
                    <AppIcon
                      app={appId}
                      aria-hidden
                      data-icon="inline-start"
                      className="size-3.5"
                    />
                    {app}
                    <PlusIcon data-icon="inline-end" />
                  </Button>
                );
              })}
            </div>
          </div>
        )}
      </div>
      <output className="sr-only">{announcement}</output>
    </SettingGroup>
  );
};
