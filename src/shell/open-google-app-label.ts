import { useLingui } from "@lingui/react/macro";

/**
 * The one Google app button's name and tooltip, which also names the
 * chosen-apps launcher it opens.
 */
export const useOpenGoogleAppLabel = () => {
  const { t } = useLingui();

  return t({
    message: "Open Google app",
    comment:
      "Tooltip and accessible name of the button, in the title bar or at the foot of the sidebar, that opens a launcher listing only the Google apps chosen for this profile; also that launcher's accessible name",
  });
};
