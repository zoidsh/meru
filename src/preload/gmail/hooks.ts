import type { HookName, PageHook } from "#core/gmail-views.ts";

/** The document's table, from its setup; none before it. */
let hooks: readonly PageHook[] = [];

export const keepHooks = (table: readonly PageHook[]) => {
  hooks = table;
};

/** The kept table, empty before the document's setup. */
export const keptHooks = () => hooks;

/** The hook so named in the kept table, if any. */
export const pageHook = (name: HookName): PageHook | undefined =>
  hooks.find((hook) => hook.name === name);
