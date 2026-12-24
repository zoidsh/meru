# CLAUDE.md

Meru is an Electron desktop client for Gmail and Google Workspace, sold with a Pro tier.

This file holds what the code can't show by itself. `package.json` has every script, and a script's or config file's own comments explain it, so read those before changing one.

## Commands

Setup is `mise install`, then `bun install --frozen-lockfile`. After changing a version in `mise.toml`, run `mise lock`, or CI's install fails.

| Task                                    | Command                                                         |
| --------------------------------------- | --------------------------------------------------------------- |
| Run the app with rebuild-on-change      | `bun run dev`                                                   |
| Format, lint with fixes, typecheck      | `bun run fmt`, `bun run lint:fix`, `bun run types`              |
| Unit tests, one file, one name          | `bun run test`, `bun run test <path>`, `bun run test -t "name"` |
| Extract strings, check the catalogs     | `bun run i18n:extract`, `bun run i18n:check`                    |
| End-to-end suite (builds the app first) | `bun run test:e2e`; on Linux `xvfb-run -a bun run test:e2e`     |
| Build for one platform                  | `bun run build:mac` / `build:linux` / `build:win`               |

- While editing, run `bun run lint && bun run types`. Before a pull request, also run `bun run fmt:check`, `bun run test` and, after touching a string, `bun run i18n:check`. CI adds the end-to-end suite on macOS, Linux and Windows.
- Run tests with `bun run test`, not `bun test`: the script first compiles the message catalogs, which aren't committed.
- `build:mac:dmg` makes an unnotarised build for local testing. Never ship it.

### Development runs

- `--profile <name>` uses `.meru/<name>` as the user data directory. Without it, a linked worktree gets a profile named after its branch and the main checkout uses the default directory, so several worktrees can run at once.
- `--debug-port <n>` opens CDP; `0` picks a free port and prints it. `--devtools` opens devtools. Options the script doesn't know go to Electron.
- `--background` opens the app behind whatever is in front. Drive it over CDP, never by raising it.
- A run is the free version unless `MERU_LICENSE_KEY` is set, or `MERU_DEV_DEVICE_ID` for a trial. A key activated in Settings lasts only until the next start.
- `MERU_PSEUDO_LOCALE=1` draws the interface in a padded, accented pseudo-locale, which shows text that doesn't fit or was never wrapped for translation.

### End-to-end tests

- Name test files `*.e2e.ts`, never `*.spec.ts`, which `bun test` would pick up.
- `MERU_SKIP_BUILD=1` reuses the build in `dist`, and `MERU_EXECUTABLE` points at another one. Don't reuse a build after `bun run dev`, which writes to the same `build-js/`. Other arguments go to Playwright.
- Account views load a page the suite serves itself. Only the tests on a signed-in profile reach Gmail.

## Branches

- `main` is releasable at every commit, and stable releases are cut from it. `beta` is `main` plus the features not yet proven, and Beta releases are cut from it.
- A feature pull request targets `beta`; a fix to something already on `main` targets `main`. Both land squashed.
- No branch ever gets a merge commit. `beta` is rebased onto `main` and force-pushed.
- Never bump the version or tag in a pull request: the updater ships whatever is tagged.

## Architecture

Bun workspaces, bundled by `scripts/build.ts` into `build-js/`. Dependencies point inward on `@meru/shared`, and nothing imports `@meru/app`.

- `@meru/app`: the main process. Entry `packages/app/index.ts`; `@/*` resolves to `packages/app/*`.
- `@meru/renderer`: the React interface Meru draws itself, with one HTML page per window or popup.
- `@meru/preload-gmail`, `@meru/preload-workspace-app`, `@meru/preload-renderer`: one preload per kind of view. The Gmail preload is one file per feature, wired in its `index.ts`.
- `@meru/shared`: what the processes share. `types.ts` has the config type and the IPC channels.
- `@meru/electron-extensions`: Chrome extension support that knows nothing of Meru. The glue is `packages/app/extensions.ts`.
- `@meru/swipe-navigation`: trackpad swipes on macOS, with a native addon.
- `@meru/verification-code`: finds verification codes in mail text.
- `@meru/ui` (shadcn-style components) and `@meru/dark-theme`.

What takes more than one file to see:

- **Windows and views.** The main window loads `main.html`. Each Gmail account and each Google app opened as a tab is a `WebContentsView` placed beside the renderer's titlebar and vertical tabs; a Google app can also have a window of its own, and Settings always does. Views paint over the renderer's HTML, so anything drawn over one is a native menu or a `Popup` from `packages/app/lib/popup.ts`. Main window routes other than `/` hide every view.
- **Objects in main.** Most modules export one singleton. `Account` owns a partitioned session, a `Gmail` and a `Tabs`. The Gmail tab can never close; the others are a live `WorkspaceApp` or a `DormantTab` that becomes one on demand.
- **Startup order** in `packages/app/index.ts` matters. `Gmail` instances exist before the window does, and nothing may delete an extension install or derived copy after `accounts.init()`.
- **Config is the event bus.** `packages/app/config.ts` is one flat store with literal `"section.camelCase"` keys and an `accounts` array. Main registers `config.onDidChange` once per collection, never per instance. The renderer reads with `useConfig()` and writes with `useConfigMutation()`. Other state main pushes to the renderer lives in `packages/renderer/lib/stores.ts`.
- **IPC** channels are declared in `packages/shared/types.ts`, handled in `packages/app/ipc.ts` and named `domain.verbNoun`.

## Environment

- Code and scripts read plain environment variables and never call `op`. `.env.example` lists the names, for a gitignored `.env`. Maintainers run a command with `op run --env-file .env.<scope>.op -- <command>`, and each of those files says which command it is for.
- Never wrap a build in `.env.trial.op`, whose device id would be built into the app, or the end-to-end suite in `.env.license.op`, which would license every app it starts.
- Never put a value resolved from 1Password, the test license key included, in a commit, comment or pull request.

## What breaks the app

- **Dependencies:** add packages with `bun add -d`. Everything is bundled, and electron-builder would ship a runtime `dependencies` entry a second time. The one exception is a native module Electron loads at runtime.
- **Electron and electron-builder upgrades** take more than green CI, which builds unsigned: signing and installer packaging first run in the release itself.
- **Fuses:** three entries in `electronFuses` are not hardening and must stay as they are.
  - `grantFileProtocolExtraPrivileges` stays on. The packaged renderer is a `file://` page inside the asar, and fails with `ERR_FILE_NOT_FOUND` without it.
  - `enableCookieEncryption` stays off. It is one-way: a downgrade after turning it on signs every account out of Gmail.
  - `resetAdHocDarwinSignature` stays on. Without it, macOS kills an unsigned arm64 build on launch.
- **Config migrations** in `packages/app/config.ts` guard every key they read, because a new install has none of them and an unguarded read stops the app from launching. They branch on a legacy key, never on a value equal to a default.
  - A pull request's CI doesn't run a new migration, because its key is above the current version. It first runs in a build at the release's version, so try it in one, on a profile with no config file too.
  - From a version's first beta until it ships as stable, a migration lands on `beta`, keyed at that version, never on `main`. A `-beta.N` build is recorded as its plain version, so a migration from `main` would be skipped for every Beta user.

## Code rules

- **Style** is decided by a rule in `@timche/oxc-configs`, never by a sweep inside a feature pull request. New code matches its neighbors until a rule lands.
- **Listeners:** before attaching one to a `webContents` or emitter, grep the file for that event on the same target and add the work to the existing handler, named after the event (`handleDidNavigate`). Listeners that attach and detach independently stay separate.
- **Views:** create them with `createChildWebContentsView()` in `packages/app/lib/web-contents.ts`.
- **Durations** come from `ms` in `@meru/shared/ms`, never the `ms` package.
- **Platforms:** use `platform` from `@electron-toolkit/utils` in main and from `@/lib/utils` in the renderer. A cross-platform accelerator uses `CommandOrControl` and `Alt`; a bare `Command` or `Option` fails silently outside macOS.
- **Renderer:** `packages/ui` components are often compound, so read the file and use its sub-components instead of `<div>` wrappers. Merge classes with `cn`, and render keyboard keys with `Kbd`. A settings field is a `ConfigSwitchField` for a boolean or a `ConfigSelectField` for a string union. A fixed set of named choices is a string union, not a boolean.
- **Changelog:** a user-visible change adds one line to `[Unreleased]` in `CHANGELOG.md`, under `Added`, `Changed` or `Fixed`, in the same commit, written for users like the lines already there. Refactors, tests, CI, docs and dependency bumps other than Electron get none. Never add a versioned section.
- **Unverified behavior:** what depends on a platform you can't run goes under a `## Not verified` heading in the pull request.

## Interface text

- Native menus, the tray and context menus are in title case on every platform. Everything the renderer draws is in sentence case.
- Wrap every string a user sees: `t` from `@lingui/core/macro` in main and the Gmail preload, `<Trans>` or `useLingui()`'s `t` from `@lingui/react/macro` in the renderer. Lint finds most unwrapped strings, but in the Gmail preload and `@meru/shared` only in the files `LOCALIZED_FILES` in `oxlint.config.ts` names, so add a file there when it gains text.
- Give a short or ambiguous label, a fragment or an unclear placeholder a translator comment: `t({ message, comment })` or `<Trans comment="…">`. A full sentence that explains itself needs none.
- `context` only separates meanings of the same English. A label each operating system words differently, such as File or Paste, is one message per platform through `byPlatform` from `@meru/shared/platform`, with `context` `"macOS"`, `"Windows"` or `"Linux"`. A label only macOS shows takes `"macOS"` alone.
- After changing a string, run the `/translate` skill before committing. It extracts the strings, translates and reviews every shipped language and runs CI's catalog checks, which fail on any missing translation. Without Claude Code, run `bun run i18n:extract` and commit the result; a maintainer adds the translations before merging.
