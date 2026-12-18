import { readdirSync } from "node:fs";

import { defineConfig } from "oxlint";
import core from "ultracite/oxlint/core";
import react from "ultracite/oxlint/react";
import vitest from "ultracite/oxlint/vitest";

const AREAS = readdirSync(new URL("src", import.meta.url), {
  withFileTypes: true,
})
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

/** A relative path that climbs out of the importing file's area into another. */
const NO_RELATIVE_CROSSING = {
  regex: String.raw`^(\.\./)+(${AREAS.join("|")})/`,
  message: "Import another area through its # alias, such as #core/….",
};

const ELECTRON_TYPES_ONLY = {
  name: "electron",
  allowTypeImports: true,
  message:
    "Only platform and the preloads import Electron by value; reach it through a platform adapter.",
};

export default defineConfig({
  extends: [core, react, vitest],
  // Installed by `skills add shadcn/ui` and kept as it comes.
  ignorePatterns: [".claude/skills/shadcn/**"],
  overrides: [
    {
      files: ["src/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          { paths: [ELECTRON_TYPES_ONLY], patterns: [NO_RELATIVE_CROSSING] },
        ],
      },
    },
    {
      files: ["src/platform/**", "src/preload/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          { patterns: [NO_RELATIVE_CROSSING] },
        ],
      },
    },
    {
      // Gmail's preload runs in every Gmail page and is held to a byte budget;
      // the budget alone would let zod in under it.
      files: ["src/preload/gmail/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "#contract/gmail.ts",
                message:
                  "Gmail's preload checks messages with #contract/gmail-channels.ts, which carries no zod.",
              },
            ],
            patterns: [
              {
                regex: "^zod(/|$)",
                message: "Gmail's preload bundles no zod.",
              },
              NO_RELATIVE_CROSSING,
            ],
          },
        ],
      },
    },
    {
      // Held to a byte budget of its own, which zod alone would blow.
      files: ["src/preload/google-app/**", "src/preload/docs/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "#contract/google-app.ts",
                message:
                  "The Google apps' preload sends with #contract/google-app-channels.ts, which carries no zod.",
              },
            ],
            patterns: [
              {
                regex: "^zod(/|$)",
                message: "A Google app's preload bundles no zod.",
              },
              NO_RELATIVE_CROSSING,
            ],
          },
        ],
      },
    },
    {
      // Runs in every page of a session, held to a byte budget of its own.
      files: ["src/preload/scroll-edge/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "#contract/page.ts",
                message:
                  "The scroll-edge preload sends with #contract/page-channels.ts, which carries no zod.",
              },
            ],
            patterns: [
              {
                regex: "^zod(/|$)",
                message: "The scroll-edge preload bundles no zod.",
              },
              NO_RELATIVE_CROSSING,
            ],
          },
        ],
      },
    },
    {
      files: ["src/core/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "electron",
                message: "core imports nothing of Electron, types included.",
              },
            ],
            patterns: [
              { regex: "^#", message: "core imports no other area." },
              NO_RELATIVE_CROSSING,
            ],
          },
        ],
      },
    },
    {
      files: ["src/contract/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "electron",
                message:
                  "contract imports nothing of Electron, types included.",
              },
            ],
            patterns: [
              {
                regex: "^#(?!core/)",
                message: "contract imports only core.",
              },
              NO_RELATIVE_CROSSING,
            ],
          },
        ],
      },
    },
    {
      // A renderer reaches main only through its preload's bridge, and no
      // renderer another's code; what two of them draw alike is in shared.
      files: ["src/shell/**", "src/settings/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "electron",
                message:
                  "A renderer imports nothing of Electron, types included.",
              },
            ],
            patterns: [
              {
                regex: "^#(?!(core|contract|i18n|ui|shared)/)",
                message:
                  "A renderer imports only core, contract, i18n, ui and shared.",
              },
              NO_RELATIVE_CROSSING,
            ],
          },
        ],
      },
    },
    {
      files: ["src/shared/**"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "electron",
                message: "shared imports nothing of Electron, types included.",
              },
            ],
            patterns: [
              {
                regex: "^#(?!(core|contract|i18n|ui)/)",
                message: "shared imports only core, contract, i18n and ui.",
              },
              NO_RELATIVE_CROSSING,
            ],
          },
        ],
      },
    },
    {
      // Catches a renderer's text left unwrapped for translation: a JSX text
      // child, or a literal in an attribute a person reads. Copy in any other
      // attribute, and in main, is left to review.
      files: ["src/**/*.tsx"],
      rules: {
        "react/jsx-no-literals": [
          "error",
          {
            noStrings: true,
            ignoreProps: true,
            restrictedAttributes: ["aria-label", "title", "alt", "placeholder"],
            allowedStrings: ["Meru"],
            // Lingui's macro, whose children are the message, links included.
            elementOverrides: { Trans: { allowElement: true } },
          },
        ],
      },
    },
    {
      // The shadcn CLI writes these components, and they stay as it writes
      // them, so the rules its style breaks are off here. A label is tied to
      // its control where it is used, through `htmlFor`.
      files: ["src/ui/**"],
      rules: {
        "jsx-a11y/label-has-associated-control": "off",
        "func-style": "off",
        "no-use-before-define": "off",
        "import/consistent-type-specifier-style": "off",
      },
    },
    {
      // Input Group's addon is a `role="group"` div that focuses its input on
      // a click, as the CLI writes it.
      files: ["src/ui/input-group.tsx"],
      rules: {
        "jsx-a11y/prefer-tag-over-role": "off",
        "jsx-a11y/click-events-have-key-events": "off",
        "jsx-a11y/no-noninteractive-element-interactions": "off",
      },
    },
    {
      // Its screen-reader "Close" is English only, so nothing of ours shows
      // the close button; any other English text in `src/ui` still fails.
      files: ["src/ui/dialog.tsx"],
      rules: { "react/jsx-no-literals": "off" },
    },
    {
      // As the CLI writes it: a Field is a `role="group"` div, its errors
      // are typed and compared loosely.
      files: ["src/ui/field.tsx"],
      rules: {
        "jsx-a11y/prefer-tag-over-role": "off",
        "typescript/array-type": "off",
        eqeqeq: "off",
      },
    },
    {
      // As the CLI writes it: an inline type import of the toggle's variants,
      // and the group's context built at each render.
      files: ["src/ui/toggle-group.tsx"],
      rules: {
        "typescript/no-import-type-side-effects": "off",
        "react/jsx-no-constructed-context-values": "off",
      },
    },
    {
      // As the CLI writes it: an Item Group is a `role="list"` div.
      files: ["src/ui/item.tsx"],
      rules: { "jsx-a11y/prefer-tag-over-role": "off" },
    },
    {
      // As the CLI writes it: a `role="status"` icon named in English
      // "Loading", which nothing of ours lets anyone hear, since each use
      // hides it and says what it waits for in words of its own.
      files: ["src/ui/spinner.tsx"],
      rules: {
        "jsx-a11y/prefer-tag-over-role": "off",
        "react/jsx-no-literals": "off",
      },
    },
    {
      // As the CLI writes it: the thumbs counted through a nested ternary.
      files: ["src/ui/slider.tsx"],
      rules: { "no-nested-ternary": "off" },
    },
    {
      // As the CLI writes it: default `render` buttons, which React
      // Compiler cannot reorder, the close button's English "Close toast",
      // which nothing of ours shows since main closes the toast, and its
      // manager's two hooks taken by member access.
      files: ["src/ui/toast.tsx"],
      rules: {
        "react/todo": "off",
        "react/no-object-type-as-default-prop": "off",
        "react/jsx-no-literals": "off",
        "prefer-destructuring": "off",
      },
    },
    {
      files: ["e2e/**"],
      rules: {
        "no-restricted-properties": [
          "error",
          ...[
            "locator",
            "frameLocator",
            "getByTestId",
            "$",
            "$$",
            "$eval",
            "$$eval",
            "waitForSelector",
          ].map((property) => ({
            property,
            message:
              "Find it through the accessibility tree: getByRole with a name, or getByLabel or getByText.",
          })),
        ],
        // A Playwright fixture must destructure its first argument even when
        // it needs no other fixture, and its `use` is not React's hook.
        "no-empty-pattern": "off",
        "react-hooks/rules-of-hooks": "off",
      },
    },
    {
      // `${productName}` and the like are electron-builder's own macros.
      files: ["electron-builder.config.ts"],
      rules: {
        "no-template-curly-in-string": "off",
      },
    },
  ],
});
