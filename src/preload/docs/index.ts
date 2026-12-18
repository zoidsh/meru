import { contextBridge } from "electron";

/**
 * What Google's Docs Offline extension sets in every Docs page, telling Docs
 * the extension lets the page read and write the clipboard. Without it Docs'
 * Edit menu offers only to install the extension rather than cut, copy and
 * paste; Meru gives that access itself (`deprecatedPaste` in
 * `#core/apps.ts`).
 *
 * Run in the page's own world, before its scripts, from its source.
 */
const markExtension = () => {
  Object.assign(window, {
    _docs_chrome_extension_exists: true,
    _docs_chrome_extension_permissions: ["clipboardRead", "clipboardWrite"],
  });
};

contextBridge.executeInMainWorld({ func: markExtension });
