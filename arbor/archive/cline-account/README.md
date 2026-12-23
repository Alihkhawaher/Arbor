# Cline's account (archived)

Archived on 2026-12-23. Each file sits at its old path under this folder; its tests were deleted.

## What it was

The sign-in to Cline's own service and everything that needed it: the account page with credits, usage and
organizations; the sign-up and onboarding pages; the errors that offered to buy credits or sign in; the notices about
the service's end; the CLI's `/account`; the dashboard's account page; Composio connectors and feature flags bound to
the account.

## Why it is archived

Cline's credits end on January 15, 2027, so a page that sells or shows them has no use.

## Where its pieces were

- `sdk/packages/core/src/account`, `auth/cline.ts`: the account service, its RPC and the sign-in itself.
- `sdk/packages/core/src/extensions/composio`: connector tools that worked through the account.
- `sdk/packages/shared/src/cline-provider-stage.ts`: the stages ("warning", "paused", "removed") of the service's end.
- `apps/vscode/src/core/controller/account`, `sdk/account-service.ts`, `services/account`: the extension's side.
  `sdk/auth-service.ts` here is the old, whole file; the one in use keeps the other providers' sign-ins.
- `apps/vscode/webview-ui/src`: `components/account`, `components/onboarding`, `context/ClineAuthContext.tsx`, the
  credit and limit errors in `components/chat`.
- `apps/cli/src`, `apps/cline-hub/src`: the CLI's and the dashboard's account pages.

## What stayed

- The `cline` provider, with an API key (Settings, or `CLINE_API_KEY`). Without a key, a task says that Arbor does not
  sign in to Cline and to add a key or choose another provider.
- A sign-in saved by an earlier version is not used and not deleted.
- The sign-ins of the other providers: ChatGPT (Codex), OpenRouter, Requesty, Hicap, OCA, and MCP servers' OAuth.

These files are not built: nothing compiles, lints, tests or packages this folder. Their imports point to their old
places and no longer resolve. Commit `077957e6b2` is the last one where all of it works.
