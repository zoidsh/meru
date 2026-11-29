import { createHoveredLinks } from "#platform/hovered-link.ts";
import type { Theme } from "#platform/theme.ts";

import { createHoveredLink } from "../hovered-link.ts";
import type { SenderRegistry } from "../senders.ts";

/**
 * A hovered link's URL in any page Meru shows, which the sender registry
 * tells from Meru's own documents at each change.
 */
export const wireHoveredLink = ({
  senders,
  theme,
}: {
  senders: Pick<SenderRegistry, "identify">;
  theme: Pick<Theme, "isDark">;
}) => {
  const hovered = createHoveredLink({
    identify: senders.identify,
    isDark: theme.isDark,
  });

  createHoveredLinks().watch(hovered.follow);
};
