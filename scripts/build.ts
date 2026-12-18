import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";

import { build as bundle } from "rolldown";
import { build as buildRenderer } from "vite";

import manifest from "../package.json" with { type: "json" };
import {
  GMAIL_PRELOAD,
  GMAIL_PRELOAD_BUDGET,
  DOCS_PRELOAD,
  DOCS_PRELOAD_BUDGET,
  GOOGLE_APP_PRELOAD,
  GOOGLE_APP_PRELOAD_BUDGET,
  SCROLL_EDGE_PRELOAD,
  SCROLL_EDGE_PRELOAD_BUDGET,
  SETTINGS_ONLY,
  appBundles,
  cleanOutDir,
  copySounds,
  copyTrayImages,
  copyWindowIcon,
  identityFor,
  outDir,
  RENDERERS,
  rendererRoot,
  rendererViteConfig,
  repositoryRoot,
  writeAppManifest,
} from "./lib/bundles.ts";
import {
  FORBIDDEN_IN_PROD,
  FORBIDDEN_IN_RELEASE,
  findForbiddenMarkers,
} from "./lib/forbidden-markers.ts";
import { buildSwipeAddon } from "./lib/swipe-addon.ts";

const target = process.argv.includes("--e2e") ? "e2e" : "prod";
const out = outDir(target);
const label = path.relative(repositoryRoot, out);

await cleanOutDir(target);

await Promise.all([
  ...appBundles(target).map((options) => bundle(options)),
  ...RENDERERS.map(async (renderer) => {
    await buildRenderer({
      configFile: rendererViteConfig,
      root: rendererRoot(renderer),
      mode: "production",
      logLevel: "warn",
      define: { MERU_E2E_BUILD: JSON.stringify(target === "e2e") },
      build: { outDir: path.join(out, renderer), emptyOutDir: true },
    });

    if (renderer === "shell") {
      await copySounds(target);
    }
  }),
  writeAppManifest(target),
  // A macOS package never ships without the two-finger swipe.
  buildSwipeAddon(target, { required: true }),
  copyTrayImages(target),
  copyWindowIcon(target),
]);

const entries = await readdir(out, { recursive: true, withFileTypes: true });

const files = await Promise.all(
  entries
    .filter((entry) => entry.isFile())
    .map(async (entry) => {
      const filePath = path.join(entry.parentPath, entry.name);

      return {
        path: path.relative(out, filePath),
        contents: await readFile(filePath, "utf-8"),
      };
    })
);

/**
 * The preload's size against `budget`. Being over is a warning, not a failure:
 * the number is watched, and a build is never refused for it.
 */
const checkPreload = (name: string, budget: number) => {
  const preload = files.find((file) => file.path === name);
  const bytes = Buffer.byteLength(preload?.contents ?? "");
  // GitHub Actions shows a line so prefixed in the run's summary.
  const annotation = process.env.GITHUB_ACTIONS === "true" ? "::warning::" : "";

  return {
    preload,
    size: `${name}: ${bytes} bytes against its budget of ${budget}`,
    warning:
      bytes > budget
        ? `${annotation}Warning: ${name} is ${bytes - budget} bytes over its budget of ${budget}`
        : undefined,
    problems: preload ? [] : [`${name} is missing`],
  };
};

/**
 * What only a module that main alone imports writes, so Gmail's preload
 * holding it means that module was imported by accident.
 */
const MAIN_ONLY_IN_GMAIL_PRELOAD = [
  // The sprite declaration, which only `gmail-stylesheets.ts` writes.
  { marker: "invert(1)", holds: "the Gmail stylesheets" },
  // A dark anchor, which only the registry in `gmail-hooks.ts` holds.
  { marker: ".Bswxkd", holds: "the hook registry" },
] as const;

const gmail = checkPreload(GMAIL_PRELOAD, GMAIL_PRELOAD_BUDGET);
const googleApp = checkPreload(GOOGLE_APP_PRELOAD, GOOGLE_APP_PRELOAD_BUDGET);
const docs = checkPreload(DOCS_PRELOAD, DOCS_PRELOAD_BUDGET);
const scrollEdge = checkPreload(
  SCROLL_EDGE_PRELOAD,
  SCROLL_EDGE_PRELOAD_BUDGET
);
const preloadProblems = [
  ...gmail.problems,
  ...googleApp.problems,
  ...docs.problems,
  ...scrollEdge.problems,
  // Neither exposes anything to the page's world.
  ...[gmail, scrollEdge]
    .filter(({ preload }) => preload?.contents.includes("contextBridge"))
    .map(({ preload }) => `${preload?.path} reaches contextBridge`),
  ...MAIN_ONLY_IN_GMAIL_PRELOAD.filter(({ marker }) =>
    gmail.preload?.contents.includes(marker)
  ).map(({ holds }) => `${GMAIL_PRELOAD} holds ${holds}, which main sends`),
];

const holdsMarkdown = (file: { contents: string }) =>
  file.contents.includes(SETTINGS_ONLY.marker);
const inSettings = (file: { path: string }) =>
  file.path.split(path.sep)[0] === SETTINGS_ONLY.folder;
const markdownProblems = [
  ...files
    .filter((file) => !inSettings(file) && holdsMarkdown(file))
    .map(
      (file) =>
        `${file.path} holds ${SETTINGS_ONLY.library}, which only the Settings window may`
    ),
  ...(files.some((file) => inSettings(file) && holdsMarkdown(file))
    ? []
    : [
        `${SETTINGS_ONLY.folder} is missing ${SETTINGS_ONLY.library}'s marker "${SETTINGS_ONLY.marker}", so the check that keeps it there checks nothing`,
      ]),
];

const hits = findForbiddenMarkers(
  files,
  target === "prod"
    ? [...FORBIDDEN_IN_PROD, ...FORBIDDEN_IN_RELEASE]
    : FORBIDDEN_IN_PROD
);

const problems = [...preloadProblems, ...markdownProblems];

if (hits.length > 0 || problems.length > 0) {
  for (const hit of hits) {
    console.error(`${label}/${hit.path} holds "${hit.marker}": ${hit.why}`);
  }

  for (const problem of problems) {
    console.error(`${label}/${problem}`);
  }

  // A rejected build must not be left for `pnpm start` or packaging to use.
  await rm(out, { recursive: true, force: true });
  console.error(`Removed ${label}.`);
  process.exit(1);
}

for (const preload of [gmail, googleApp, docs, scrollEdge]) {
  console.log(preload.size);

  if (preload.warning) {
    console.warn(preload.warning);
  }
}

console.log(
  `Built ${identityFor(target).productName} ${manifest.version} into ${label}; checked ${files.length} files for markers it must not hold, for ${SETTINGS_ONLY.library} outside ${SETTINGS_ONLY.folder}, ${GMAIL_PRELOAD} and ${SCROLL_EDGE_PRELOAD} for contextBridge and ${MAIN_ONLY_IN_GMAIL_PRELOAD.map(({ holds }) => holds).join(" and ")}`
);
