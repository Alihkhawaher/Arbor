# Cline's old browser tool (archived)

These files are Cline's old browser tool, as it was in Cline 4.1.30, moved here with `git mv` so their history stays.
Each one sits at its old path under this folder (`apps/vscode/...`).

## What it was

In earlier Cline versions the model could drive a Puppeteer browser with the `browser_action` tool: launch a page, click,
type, scroll, take screenshots. These files were what was left of it in 4.1.30:

- `proto/cline/browser.proto`: the `BrowserService` RPCs between the webview and the extension.
- `src/core/controller/browser/`: that service's five handlers (connection info, test connection, discover a
  browser, find Chrome, relaunch Chrome in debug mode).
- `src/services/browser/BrowserSession.ts` and `BrowserDiscovery.ts`: the Puppeteer session and the search for a
  local or remote Chrome.
- `webview-ui/src/components/browser/BrowserSettingsMenu.tsx`: the browser's settings popup.
- `webview-ui/src/components/chat/BrowserSessionRow.tsx`: the chat row that showed a browser session.

## Why it is archived

Cline 4.x no longer offers `browser_action` to the model, so this was dead code. Arbor has its own browser pane
with full page control for the model: `apps/vscode/src/sdk/fork-browser.ts`.

## These files are not built

Nothing compiles, lints, tests or packages this folder: the extension's `tsconfig`, the webview's, biome and vitest
only look inside `apps/vscode`, and the proto build reads only `apps/vscode/proto`. The imports in these files point
to their old places and no longer resolve.

## What stayed in the extension

- `BrowserSettings` and `Viewport` moved from `browser.proto` into `apps/vscode/proto/cline/state.proto` (same
  `cline` package, same field numbers), because the browser settings and their state keys are still in the state.
  The archived `browser.proto` here still has its own copy of them.
- `src/services/browser/UrlContentFetcher.ts` and `utils.ts`: they fetch pages for `@url` mentions.
- `src/shared/BrowserSettings.ts`, the `browserSettings` state key, `core/controller/web/openInBrowser.ts` and the
  browser telemetry.
- An old saved chat with a browser session shows one short line in its place:
  "A browser session from Cline's old browser tool (archived)"
  (`webview-ui/src/components/chat/chat-view/components/messages/MessageRenderer.tsx`).
