# Cline's remote config (archived)

Archived on 2026-12-23. Each file sits at its old path under this folder; its tests were deleted.

## What it was

An organization's policies, fetched with Cline's account: fixed providers and models, rules, workflows and skills,
allowed MCP servers, telemetry, and the upload of chats to the organization's storage.

## Why it is archived

It came only with a signed-in Cline account of an organization, and that sign-in is gone (`../cline-account`).

## Where its pieces were

- `sdk/packages/shared/src/remote-config`, `sdk/packages/core/src/remote-config`: the format, its files and the
  session's part. It was the subpath `@cline/shared/remote-config`.
- `apps/vscode/proto/cline/remote_config.proto`, `src/core/controller/remoteConfig`, `src/core/storage/remote-config`,
  `src/sdk/remote-config-refresh-coordinator.ts`, `src/shared/remote-config`: the extension's side.
- `apps/vscode/webview-ui/src/hooks/useRemoteConfigSettings.ts`: the locked fields in the settings.

## What stayed

- An MCP server that an organization had set up stays in the user's settings as an ordinary server.
- Policies saved by an earlier version are not read and not deleted.

These files are not built: nothing compiles, lints, tests or packages this folder. Their imports point to their old
places and no longer resolve. Commit `077957e6b2` is the last one where all of it works.
