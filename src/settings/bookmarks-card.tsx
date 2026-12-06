import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useId } from "react";

import type { SettingsState } from "#contract/settings.ts";
import { Field, FieldDescription } from "#ui/field.tsx";

import { BookmarksDialog } from "./bookmarks-dialog.tsx";
import { useNeedsPro } from "./pro-badge.tsx";
import { SettingGroup } from "./setting-group.tsx";

type ListedProfile = SettingsState["profiles"][number];

/** How many bookmarks a profile has, and Manage… to open the list. */
export const BookmarksCard = ({ profile }: { profile: ListedProfile }) => {
  const { t } = useLingui();
  const pro = useNeedsPro().capability("bookmarks");
  const countId = useId();
  const count = profile.bookmarks.length;
  const title = t({
    message: "Bookmarks",
    context: "settings card",
    comment:
      "Title of the card on a profile's page in Settings that lists its bookmarks, the pages saved to open from New tab",
  });
  const description = t({
    message: "Open these from New tab.",
    comment:
      "Description of the Bookmarks card on a profile's page in Settings; New tab is the launcher at the bottom of the sidebar or in the title bar, opened with Command+T or Ctrl+T",
  });

  return (
    <SettingGroup title={title} description={description}>
      <Field orientation="horizontal">
        <FieldDescription id={countId} className="flex-1">
          {count === 0
            ? t({
                message: "You haven't bookmarked any pages yet.",
                comment:
                  "Shown in the Bookmarks card on a profile's page in Settings, and in its dialog, while the profile has no bookmarks",
              })
            : t({
                message: plural(count, {
                  one: "# bookmark",
                  other: "# bookmarks",
                }),
                comment:
                  "How many bookmarks a profile has, in its Bookmarks card in Settings; the list itself opens with Manage…",
              })}
        </FieldDescription>
        <BookmarksDialog
          profile={profile}
          pro={pro}
          describedBy={countId}
          heading={title}
          description={description}
        />
      </Field>
    </SettingGroup>
  );
};
