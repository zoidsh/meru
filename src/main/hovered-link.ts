import { noop } from "es-toolkit";

import { hoveredLinkText } from "#core/hovered-link.ts";
import type { HoveredLink } from "#platform/hovered-link.ts";

import { isPage } from "./page-menu.ts";
import type { SenderIdentity } from "./senders.ts";

export interface HoveredLinkDeps {
  /** What a web contents is, by its id, as the registry has it now. */
  identify: (webContentsId: number) => SenderIdentity | undefined;
  /** Whether Meru's theme is dark now. */
  isDark: () => boolean;
}

/**
 * Shows where a hovered link leads at the bottom left of any page Meru shows,
 * as a browser's status bubble does. The URL is never logged or kept: it goes
 * back only into the page it came from.
 */
export const createHoveredLink = ({ identify, isDark }: HoveredLinkDeps) => ({
  /** Shows or hides the pill for a change of the link under the pointer. */
  follow: ({ webContentsId, pageUrl, targetUrl, draw }: HoveredLink) => {
    if (!isPage(identify(webContentsId))) {
      return;
    }

    const text = hoveredLinkText(pageUrl, targetUrl);

    // A page gone or between documents refuses the script, and there is
    // nothing to show in it then; a line per hover would flood the log.
    draw(text === undefined ? undefined : { text, dark: isDark() }).catch(noop);
  },
});
