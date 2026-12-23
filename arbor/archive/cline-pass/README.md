# ClinePass (archived)

Archived on 2026-12-23. Each file sits at its old path under this folder; its tests were deleted.

## What it was

Cline's monthly plan, offered as the provider `cline-pass`: its settings page, the offers to subscribe, and the errors
about its limits.

## Why it is archived

ClinePass ends on January 15, 2027.

## Where its pieces were

- `apps/vscode/webview-ui/src/components`: the provider page, the card, the hint and the limit errors.
- `apps/vscode/src/core/controller`: the choice of the provider and the check of the subscription.
- The provider itself was an entry in `sdk/packages/llms/src/providers/builtins.ts` and in the generated model lists,
  with its error texts in `errors.ts`; see the commit named below.

## What stayed

- Settings that name `cline-pass` are kept as they are. The provider list then shows no choice, with the note
  "ClinePass is no longer available in Arbor. Choose another provider."; a task that uses it stops with the same
  message.
- Old chats that used it still open.

These files are not built: nothing compiles, lints, tests or packages this folder. Their imports point to their old
places and no longer resolve. Commit `077957e6b2` is the last one where all of it works.
