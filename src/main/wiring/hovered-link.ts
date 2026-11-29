import { createHoveredLinks } from "#platform/hovered-link.ts";

import { createHoveredLink } from "../hovered-link.ts";
import type { SenderRegistry } from "../senders.ts";

/**
 * A hovered link's URL in any page Meru shows, which the sender registry
 * tells from Meru's own documents at each change.
 */
export const wireHoveredLink = ({
  senders,
}: {
  senders: Pick<SenderRegistry, "identify">;
}) => {
  const hovered = createHoveredLink({ identify: senders.identify });

  createHoveredLinks().watch(hovered.follow);
};
