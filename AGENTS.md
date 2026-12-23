# Working on Arbor

Arbor's code: a VS Code extension (`apps/vscode`), a command line program (`apps/cli`), its Hub page
(`apps/cline-hub`) and the parts they share (`sdk/packages`). Rules, build and tests of the project: `CLAUDE.md`. What was
added and why: `arbor/PLAN.md`.

## Tools

- **Bun 1.4.2** installs packages, runs scripts and tests, never npm, yarn or pnpm. One `bun.lock` at the root.
- **Node 22 or later** is what the extension runs on (`dist/extension.js`, CommonJS). `node:` imports, `platform: "node"` and
  `ELECTRON_RUN_AS_NODE` are right as they are.

- **Few packages.** Before adding one: can Node, the browser or thirty lines of our own do it? A new package needs a reason in
  the commit's text. What stands in for removed ones: `arbor/PLAN.md`, "Few packages".

## Building

- The packages in `sdk/packages` find each other through their built `dist/`: run `bun run build:sdk` after changing one, before
  running the command line program, its tests or the extension's.
- After a change in `apps/vscode/proto/*.proto`: `bun run protos` in `apps/vscode`. It writes `src/generated` and
  `src/shared/proto`; don't edit those.
- Parts: `bun run build:webview`, then `bun esbuild.mjs`, in `apps/vscode`. The package itself: `bash arbor/build.sh`.
- The command line program: `bun run cli` runs it from source; `bun script/build.ts --single` in `apps/cli` makes the program.

## Tests

A test's import says what runs it: `vitest`, `bun:test` (one process for each file: `bun scripts/run-bun-unit-tests.ts`), or
`mocha` (needs a VS Code: `bun run test:integration`). `bun run test:e2e` opens VS Code windows.

## In the extension's code

- **Network:** never the global `fetch`: use `fetch` or `requestJson` from `@/shared/net`, also for a
  client library, or a proxy is passed by. Tests replace it with `mockFetchForTesting`. The page (`webview-ui`) uses the
  browser's own `fetch`.
- **Settings and state:** through `StateManager`, never VS Code's `context.globalState` or `context.secrets`. A new key goes into
  `src/shared/storage/state-keys.ts`. The files are in `~/.arbor/data`, and the command line program reads them too.
- **A new call from the page to the extension:** the rpc in `proto/cline/<area>.proto`, `bun run protos`, the handler in
  `src/core/controller/<area>/<rpc>.ts`, then `<Area>ServiceClient.<rpc>` in the page. Fields that are gone stay `reserved`.

## In the engine's code (`sdk/packages`)

How it fits together: `sdk/ARCHITECTURE.md`. A provider's odd option goes into the table `PROVIDER_OPTION_RULES`
(`llms/src/providers/routing`) as a named rule, what a model can do into `providers/model-facts.ts` or its catalog data; no
guessing from a model's name without a test for the names it must not match.
