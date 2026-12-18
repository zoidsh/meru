import { hookMatches } from "./health.ts";
import { pageHook } from "./hooks.ts";

/**
 * Reports, at each `check`, whether Gmail shows its out-of-office banner,
 * when that differs from the last reported. The banner is still there while
 * its hide takes it from view, so the report does not follow the hide.
 */
export const watchOutOfOffice = (
  root: ParentNode,
  send: (outOfOffice: boolean) => void
) => {
  let sent: boolean | undefined;

  return {
    check: () => {
      const hook = pageHook("outOfOffice");

      if (!hook) {
        return;
      }

      const outOfOffice = hookMatches(hook, root).length > 0;

      if (outOfOffice !== sent) {
        sent = outOfOffice;
        send(outOfOffice);
      }
    },
  };
};
