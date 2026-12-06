import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useId } from "react";

import type { SettingsState } from "#contract/settings.ts";
import { Field, FieldDescription } from "#ui/field.tsx";

import { useNeedsPro } from "./pro-badge.tsx";
import { SavedSearchesDialog } from "./saved-searches-dialog.tsx";
import { SettingGroup } from "./setting-group.tsx";

type ListedProfile = SettingsState["profiles"][number];

/** How many saved searches a profile has, and Manage… to open the list. */
export const SavedSearchesCard = ({ profile }: { profile: ListedProfile }) => {
  const { t } = useLingui();
  const pro = useNeedsPro().capability("savedSearches");
  const countId = useId();
  const count = profile.savedSearches.length;
  const title = t({
    message: "Saved searches",
    comment:
      "Title of the card on a profile's page in Settings that lists its saved Gmail searches",
  });
  const description = t({
    message:
      "Open these from the title bar or from Saved Searches in the Mail menu.",
    comment:
      "Description of the Saved searches card on a profile's page in Settings; the title bar is the strip across the top of the main window, with a Saved searches button; Saved Searches and Mail name the menus as the app's menu bar shows them",
  });

  return (
    <SettingGroup title={title} description={description}>
      <Field orientation="horizontal">
        <FieldDescription id={countId} className="flex-1">
          {count === 0
            ? t({
                message: "You haven't saved any searches yet.",
                comment:
                  "Shown in the Saved searches card on a profile's page in Settings while it has none",
              })
            : t({
                message: plural(count, {
                  one: "# saved search",
                  other: "# saved searches",
                }),
                comment:
                  "How many saved searches a profile has, in its Saved searches card in Settings; the list itself opens with Manage…",
              })}
        </FieldDescription>
        <SavedSearchesDialog
          profile={profile}
          pro={pro}
          describedBy={countId}
          title={title}
          description={description}
        />
      </Field>
    </SettingGroup>
  );
};
