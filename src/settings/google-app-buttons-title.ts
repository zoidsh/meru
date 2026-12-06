import { useLingui } from "@lingui/react/macro";

/**
 * The feature's name, which titles both the profile page's card and the
 * Appearance page's group.
 */
export const useGoogleAppButtonsTitle = () => {
  const { t } = useLingui();

  return t({
    message: "Google app buttons",
    comment:
      "Title of the card on a profile's page in Settings listing the Google apps that open with one click from the title bar or the sidebar, and of the group on the Appearance page that sets how they show",
  });
};
