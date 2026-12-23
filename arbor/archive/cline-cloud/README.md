# Cline's cloud sessions (archived)

Archived on 2026-12-23. Each file sits at its old path under this folder; its tests were deleted.

## What it was

Tasks that ran in a sandbox of Cline's service instead of on this computer: the choice between Local and Cloud, the
GitHub connection, the cloud model, the status badges in History, moving a local task to the cloud, and the file
publishing of such a task. It was behind a flag that Arbor never turned on.

## Why it is archived

It needs Cline's account and credits, which end on January 15, 2027.

## Where its pieces were

- `sdk/packages/core/src/cloud`, `services/cloud-handoff`, `artifacts/cloud`, `hub/server/cloud-session-service.ts`:
  the client, the handoff of a Git snapshot and the Hub's side. It was the subpath `@cline/core/cloud`.
- `apps/vscode/proto/cline/cloud.proto`, `src/core/controller/cloud`, `src/services/cloud`, `src/shared/cloud`,
  `src/sdk/cloud-*.ts`, `src/sdk/sdk-cloud-*.ts`: the extension's side.
- `apps/vscode/webview-ui/src/components/cloud` and two hooks: the pages.
- `apps/cli/src`: the CLI's list of cloud sessions.

## What stayed

- Nothing of the cloud tasks themselves: Cline's service kept them, not this computer, so History no longer lists them.
- The `publish_artifacts` tool of the SDK (`artifacts/publish.ts`), which takes any publisher.

These files are not built: nothing compiles, lints, tests or packages this folder. Their imports point to their old
places and no longer resolve. Commit `077957e6b2` is the last one where all of it works.
