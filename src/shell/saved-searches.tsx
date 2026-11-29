import { Trans, useLingui } from "@lingui/react/macro";
import { MailSearchIcon, SearchIcon } from "lucide-react";
import { useId, useState } from "react";

import type { ShellState } from "#contract/shell.ts";
import { filterSavedSearches } from "#core/saved-searches.ts";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "#ui/command.tsx";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "#ui/empty.tsx";

import { OverlayCard } from "./overlay-card.tsx";
import { shellCalls, useShellState } from "./sync.ts";
import { TitlebarButton } from "./titlebar-button.tsx";

const focus = (element: HTMLElement | null) => {
  element?.focus();
};

type Listed = Extract<ShellState["overlay"], { kind: "saved-searches" }>;

/**
 * Saved searches, over the selected profile's Gmail: a field that filters
 * the profile's searches by name or query, and a row each, its name and,
 * when it has one, its query beside it. Up, Down and Enter or a click run
 * one in Gmail. With none, the field is off and the list, which takes the
 * focus, is described by the empty state under it.
 */
export const SavedSearchesOverlay = ({ searches }: Listed) => {
  const { t } = useLingui();
  const headingId = useId();
  const emptyId = useId();
  const [query, setQuery] = useState("");
  const none = searches.length === 0;
  const label = t({
    message: "Saved searches",
    comment:
      "Name of the card over Gmail that lists the profile's saved searches, to run one",
  });

  return (
    <OverlayCard kind="saved-searches" labelledBy={headingId}>
      <h2 id={headingId} className="sr-only">
        {label}
      </h2>
      <Command shouldFilter={false} label={label} className="min-h-0">
        <CommandInput
          ref={none ? undefined : focus}
          value={query}
          onValueChange={setQuery}
          disabled={none}
          placeholder={t({
            message: "Search saved searches",
            comment:
              "Placeholder of the search field of the Saved searches card, which filters the profile's saved searches by name or query",
          })}
          autoComplete="off"
          spellCheck={false}
          // Not by viewport: this document's is the overlay's own view.
          className="text-sm"
        />
        <CommandList
          ref={none ? focus : undefined}
          tabIndex={none ? 0 : undefined}
          aria-describedby={none ? emptyId : undefined}
          className="min-h-0"
          label={t({
            message: "Saved searches",
            context: "list",
            comment:
              "Accessible name of the list under the Saved searches card's field, read by screen readers",
          })}
        >
          {!none && (
            <CommandEmpty>
              <Trans comment="Said in the Saved searches card when no saved search's name or query holds what was typed">
                No saved searches found.
              </Trans>
            </CommandEmpty>
          )}
          {!none && (
            <CommandGroup>
              {filterSavedSearches(searches, query).map((search) => (
                <CommandItem
                  key={search.id}
                  value={search.id}
                  onSelect={() => {
                    shellCalls().runSavedSearch({ id: search.id });
                  }}
                >
                  <SearchIcon aria-hidden />
                  <span className="min-w-0 flex-1 truncate">
                    {search.label ?? search.query}
                  </span>
                  {search.label !== null && (
                    <CommandShortcut className="max-w-1/2 truncate tracking-normal">
                      {search.query}
                    </CommandShortcut>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
        {none && (
          <Empty id={emptyId}>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MailSearchIcon />
              </EmptyMedia>
              <EmptyTitle>
                <Trans comment="Heading of the Saved searches card while the profile has no saved search">
                  No saved searches yet
                </Trans>
              </EmptyTitle>
              <EmptyDescription>
                <Trans comment="Shown in the Saved searches card while the profile has no saved search; the Mail menu is the app's menu of that name, whose Saved Searches holds Save Current Search">
                  Save a search from the Mail menu to run it from here.
                </Trans>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </Command>
    </OverlayCard>
  );
};

/**
 * Saved searches in the title bar, while Gmail is the active tab, pressed
 * while its card is open.
 */
export const SavedSearchesButton = () => {
  const { t } = useLingui();
  const shortcut = useShellState("shortcuts")?.["savedSearches.toggle"];

  return (
    <TitlebarButton
      data-opens="saved-searches"
      pressed={useShellState("overlay")?.kind === "saved-searches"}
      label={t({
        message: "Saved searches",
        context: "button",
        comment:
          "Accessible name and tooltip of the title bar button that opens the list of the profile's saved Gmail searches, pressed while it shows",
      })}
      shortcut={shortcut}
      onClick={() => {
        shellCalls().toggleSavedSearches({});
      }}
    >
      <MailSearchIcon />
    </TitlebarButton>
  );
};
