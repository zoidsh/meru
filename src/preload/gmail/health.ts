import type { GmailHealth } from "#contract/gmail-channels.ts";
import { VIEW_ANCHORS, decideHook, detectViews } from "#core/gmail-views.ts";
import type {
  HookName,
  HookStatus,
  PageHook,
  Witness,
} from "#core/gmail-views.ts";

/**
 * How long a check waits to look again before calling a hook broken. The
 * suite's build waits 500 ms, so its tests do not spend their time waiting.
 */
export const RECHECK_MS = MERU_E2E_BUILD ? 500 : 3000;

export interface HealthPage {
  root: ParentNode;
  hash: string;
  isVisible: (element: Element) => boolean;
  /** The table main sent, whose hooks alone are reported. */
  hooks: readonly PageHook[];
}

/** A selector this engine cannot parse matches nothing, as it does in CSS. */
const select = (root: ParentNode, selector: string): Element[] => {
  try {
    return [...root.querySelectorAll(selector)];
  } catch {
    return [];
  }
};

/** What the hook's selectors find in `root`, in their order. */
export const hookMatches = (hook: PageHook, root: ParentNode = document) =>
  hook.selectors.flatMap((selector) => select(root, selector));

const related = (a: Element, b: Element) => a.contains(b) || b.contains(a);

/** Every hook's status in the views the page shows, without the timing. */
export const checkHealth = ({
  root,
  hash,
  isVisible,
  hooks,
}: HealthPage): Omit<GmailHealth, "ms"> => {
  const views = detectViews(
    {
      list: select(root, VIEW_ANCHORS.list).some(isVisible),
      thread: select(root, VIEW_ANCHORS.thread).length > 0,
      compose: select(root, VIEW_ANCHORS.compose).length > 0,
    },
    hash
  );
  const statuses = Object.fromEntries(
    hooks.map((hook) => {
      const matches = hookMatches(hook, root);
      const witnesses =
        hook.witness === undefined
          ? []
          : select(root, hook.witness).filter(isVisible);
      let witness: Witness = "none";

      if (witnesses.length > 0) {
        witness = witnesses.every((each) =>
          matches.some((match) => related(match, each))
        )
          ? "covered"
          : "uncovered";
      }

      return [
        hook.name,
        decideHook(hook.requiredIn, views, matches.length > 0, witness),
      ];
    })
  ) as Record<HookName, HookStatus>;

  return { views, hooks: statuses };
};
