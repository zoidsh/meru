import { messageIdOf, messageLink } from "#core/meru-link.ts";
import type { ContextMenus } from "#platform/context-menu.ts";

import { createPageMenu } from "../page-menu.ts";
import type { PageMenuDeps } from "../page-menu.ts";
import type { SenderRegistry } from "../senders.ts";
import { systemPageMenus } from "./test-build.ts";

/**
 * The menu of a right click in any page Meru shows, which the sender
 * registry tells from Meru's own documents at the click. Copy Message Link
 * takes the account's address from its feed, so it shows once that is read.
 */
export const wirePageMenu = ({
  contextMenus,
  senders,
  address,
  ...deps
}: Omit<PageMenuDeps, "identify" | "messageLinkOf"> & {
  contextMenus: ContextMenus;
  senders: Pick<SenderRegistry, "identify">;
  /** The address the profile's feed names, once read. */
  address: (profileId: string) => string | undefined;
}) => {
  const pageMenu = createPageMenu({
    ...deps,
    identify: senders.identify,
    messageLinkOf: ({ profileId }, url) => {
      const signedIn = address(profileId);
      const messageId = messageIdOf(url);

      return signedIn === undefined || messageId === undefined
        ? undefined
        : messageLink(signedIn, messageId);
    },
  });

  systemPageMenus(contextMenus).watch(pageMenu.open);
};
