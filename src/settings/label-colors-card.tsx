import { useLingui } from "@lingui/react/macro";
import { debounce, noop } from "es-toolkit";
import { PlusIcon, XIcon } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { RefObject } from "react";

import type { SettingsState } from "#contract/settings.ts";
import {
  cleanLabelName,
  LABEL_COLORS_MAX,
  LABEL_NAME_MAX_LENGTH,
  LABEL_TEXT_COLORS,
} from "#core/label-colors.ts";
import type { LabelColorChange, LabelTextColor } from "#core/label-colors.ts";
import { Button } from "#ui/button.tsx";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldSeparator,
} from "#ui/field.tsx";
import { Input } from "#ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#ui/select.tsx";

import { ProBadge, useNeedsPro } from "./pro-badge.tsx";
import { SettingGroup } from "./setting-group.tsx";
import { settingsCalls } from "./sync.ts";

type ListedProfile = SettingsState["profiles"][number];

type ListedColor = ListedProfile["labelColors"][number];

/** How long a dragged color waits for the next before it is written. */
const COLOR_WRITE_MS = 250;

const update = (
  profileId: string,
  labelColorId: string,
  change: LabelColorChange
) => {
  settingsCalls()
    .updateLabelColor({ profileId, labelColorId, ...change })
    .catch(noop);
};

/**
 * The label's name as typed, saved, and then shown as stored, on Enter, on
 * leaving the field or on leaving the page; Escape puts back the saved one. A
 * name saved elsewhere shows unless the field has focus.
 */
const NameInput = ({
  profileId,
  entry,
  shown,
  register,
}: {
  profileId: string;
  entry: ListedColor;
  shown: string;
  register: (element: HTMLInputElement | null) => void;
}) => {
  const { t } = useLingui();
  const [text, setText] = useState(entry.label);
  const input = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (document.activeElement !== input.current) {
      setText(entry.label);
    }
  }, [entry.label]);

  const save = () => {
    const name = cleanLabelName(text);

    if (name === undefined) {
      return;
    }

    setText(name);

    if (name !== entry.label) {
      update(profileId, entry.id, { label: name });
    }
  };

  // Leaving the page by the menu's Back or by closing the window blurs
  // nothing, so what is typed is saved as the field or the document goes.
  const saveOnLeaving = useEffectEvent(save);

  useEffect(() => {
    const onPageHide = () => {
      saveOnLeaving();
    };

    window.addEventListener("pagehide", onPageHide);

    return () => {
      window.removeEventListener("pagehide", onPageHide);
      saveOnLeaving();
    };
  }, []);

  return (
    <Input
      ref={(element) => {
        input.current = element;
        register(element);
      }}
      value={text}
      maxLength={LABEL_NAME_MAX_LENGTH}
      placeholder={t({
        message: "Label name",
        comment:
          "Placeholder of the field in Settings' Label colors card that takes the exact name of a Gmail label; label is Gmail's word",
      })}
      autoComplete="off"
      spellCheck={false}
      aria-label={t({
        message: `Name of ${shown}`,
        comment:
          "Accessible name of the field in Settings' Label colors card holding a Gmail label's name; {shown} is the label's name, or New label while it has none",
      })}
      className="min-w-0 flex-1"
      onChange={(event) => {
        setText(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          save();
        } else if (event.key === "Escape") {
          event.preventDefault();
          setText(entry.label);
        }
      }}
      onBlur={save}
    />
  );
};

/**
 * The color, written a moment after the last change, so dragging in the
 * system's picker writes once it rests; leaving the field writes at once.
 */
const ColorInput = ({
  profileId,
  entry,
  shown,
}: {
  profileId: string;
  entry: ListedColor;
  shown: string;
}) => {
  const { t } = useLingui();
  const [value, setValue] = useState(entry.color);
  const [stored, setStored] = useState(entry.color);
  const write = useMemo(
    () =>
      debounce((color: string) => {
        update(profileId, entry.id, { color });
      }, COLOR_WRITE_MS),
    [profileId, entry.id]
  );

  // A color saved elsewhere, or this one coming back, shows.
  if (stored !== entry.color) {
    setStored(entry.color);
    setValue(entry.color);
  }

  useEffect(() => {
    const flush = () => {
      write.flush();
    };

    window.addEventListener("pagehide", flush);

    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [write]);

  return (
    <Input
      type="color"
      value={value}
      aria-label={t({
        message: `Color of ${shown}`,
        comment:
          "Accessible name of the color picker in Settings' Label colors card; {shown} is the Gmail label's name, or New label while it has none",
      })}
      className="w-12 shrink-0 px-1"
      onChange={(event) => {
        setValue(event.target.value);
        write(event.target.value);
      }}
      onBlur={() => {
        write.flush();
      }}
    />
  );
};

const LabelColorRow = ({
  profileId,
  entry,
  registerInput,
  removeButtons,
  onRemove,
}: {
  profileId: string;
  entry: ListedColor;
  registerInput: (element: HTMLInputElement | null) => void;
  removeButtons: RefObject<Map<string, HTMLButtonElement>>;
  onRemove: () => void;
}) => {
  const { t } = useLingui();
  const shown =
    entry.label ||
    t({
      message: "New label",
      comment:
        "Stands for a Gmail label's name in Settings' Label colors card while its row has no name yet",
    });
  const textColors: Record<LabelTextColor, string> = {
    auto: t({
      message: "Automatic",
      comment:
        "Choice of a label color's text color in Settings: white or black, whichever reads better on the color",
    }),
    white: t({
      message: "White",
      comment: "Choice of a label color's text color in Settings",
    }),
    black: t({
      message: "Black",
      comment: "Choice of a label color's text color in Settings",
    }),
  };

  return (
    <Field orientation="horizontal" aria-label={shown}>
      <NameInput
        profileId={profileId}
        entry={entry}
        shown={shown}
        register={registerInput}
      />
      <ColorInput profileId={profileId} entry={entry} shown={shown} />
      <Select
        items={LABEL_TEXT_COLORS.map((value) => ({
          value,
          label: textColors[value],
        }))}
        value={entry.textColor}
        onValueChange={(chosen) => {
          if (chosen !== null) {
            update(profileId, entry.id, { textColor: chosen });
          }
        }}
      >
        <SelectTrigger
          className="shrink-0"
          aria-label={t({
            message: `Text color of ${shown}`,
            comment:
              "Accessible name of the menu in Settings' Label colors card choosing the color of a label's text; {shown} is the Gmail label's name, or New label while it has none",
          })}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          <SelectGroup>
            {LABEL_TEXT_COLORS.map((value) => (
              <SelectItem key={value} value={value}>
                {textColors[value]}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <Button
        ref={(button) => {
          if (button) {
            removeButtons.current.set(entry.id, button);
          } else {
            removeButtons.current.delete(entry.id);
          }
        }}
        variant="ghost"
        size="icon-sm"
        aria-label={t({
          message: `Remove ${shown}`,
          comment:
            "Button in Settings' Label colors card that removes a label's color at once; {shown} is the Gmail label's name, or New label while it has none",
        })}
        title={t({
          message: "Remove",
          comment:
            "Tooltip of the button in Settings that removes a label's color",
        })}
        onClick={(event) => {
          // The next row moves under the pointer, so a double-click would
          // remove it too; a key press has a detail of 0.
          if (event.detail <= 1) {
            onRemove();
          }
        }}
      >
        <XIcon />
      </Button>
    </Field>
  );
};

/** A profile's own colors for its Gmail labels, each changed in place. */
export const LabelColorsCard = ({ profile }: { profile: ListedProfile }) => {
  const { t } = useLingui();
  const entries = profile.labelColors;
  const pro = useNeedsPro().capability("labelColors");
  const addId = useId();
  const addButton = useRef<HTMLButtonElement>(null);
  const removeButtons = useRef(new Map<string, HTMLButtonElement>());
  // The new row whose name field takes focus once it shows, which may be
  // before or after the call that added it answers.
  const named = useRef<string>(undefined);
  const nameInputs = useRef(new Map<string, HTMLInputElement>());
  // Where focus goes once the render it waits for is done, a new object for
  // each request so one asked for again runs again.
  const [focusNext, setFocusNext] = useState<{ removeOf?: string }>();

  useEffect(() => {
    if (focusNext === undefined) {
      return;
    }

    const target =
      focusNext.removeOf === undefined
        ? addButton.current
        : removeButtons.current.get(focusNext.removeOf);

    if (target) {
      target.focus();
      setFocusNext(undefined);
    }
  }, [focusNext]);

  const registerInput = (id: string) => (element: HTMLInputElement | null) => {
    if (!element) {
      nameInputs.current.delete(id);

      return;
    }

    nameInputs.current.set(id, element);

    if (named.current === id) {
      named.current = undefined;
      element.focus();
    }
  };

  const add = async () => {
    const id = await settingsCalls().addLabelColor({ profileId: profile.id });

    if (id === null) {
      return;
    }

    const shown = nameInputs.current.get(id);

    if (shown) {
      shown.focus();
    } else {
      named.current = id;
    }
  };

  const remove = (entry: ListedColor, index: number) => {
    const next = entries[index + 1];

    setFocusNext(next ? { removeOf: next.id } : {});
    settingsCalls()
      .removeLabelColor({ profileId: profile.id, labelColorId: entry.id })
      .catch(noop);
  };

  return (
    <SettingGroup
      title={t({
        message: "Label colors",
        comment:
          "Title of the card on a profile's page in Settings that gives Gmail labels colors of the person's own; label is Gmail's word",
      })}
      description={t({
        message:
          "Give a Gmail label a color of your own. Type its name as it appears on your emails.",
        comment:
          "Description of the Label colors card on a profile's page in Settings; a nested label's name includes its parent, as Gmail shows it on an email",
      })}
    >
      <div className="flex flex-col gap-4">
        {entries.length > 0 ? (
          <FieldGroup>
            {/* Flat and keyed, so a row keeps its element, and focus, as one before it goes. */}
            {entries.flatMap((entry, index) => [
              ...(index > 0
                ? [<FieldSeparator key={`separator:${entry.id}`} />]
                : []),
              <LabelColorRow
                key={entry.id}
                profileId={profile.id}
                entry={entry}
                registerInput={registerInput(entry.id)}
                removeButtons={removeButtons}
                onRemove={() => {
                  remove(entry, index);
                }}
              />,
            ])}
          </FieldGroup>
        ) : (
          // The free version lists none, whatever is stored.
          !pro && (
            <FieldDescription>
              {t({
                message: "You haven't added any label colors yet.",
                comment:
                  "Shown in the Label colors card on a profile's page in Settings while it has none",
              })}
            </FieldDescription>
          )
        )}
        <div className="flex items-center gap-2">
          <Button
            ref={addButton}
            id={addId}
            variant="outline"
            size="sm"
            disabled={pro || entries.length >= LABEL_COLORS_MAX}
            onClick={() => {
              add().catch(noop);
            }}
          >
            <PlusIcon data-icon="inline-start" />
            {t({
              message: "Add label color",
              comment:
                "Button on a profile's page in Settings that adds a row for a Gmail label's color",
            })}
          </Button>
          {pro && <ProBadge labelledBy={addId} />}
        </div>
      </div>
    </SettingGroup>
  );
};
