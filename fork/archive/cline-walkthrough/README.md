# Cline's walkthrough (archived)

Cline's VS Code walkthrough, *Meet Arbor, your new coding partner* (id `ClineWalkthrough`), as it was in Cline 4.1.30
with its title changed. The five step files are moved here with `git mv` so their history stays, each at its old path
under this folder (`apps/vscode/walkthrough/step*.md`). `walkthrough.json` is its entry from `apps/vscode/package.json`.

## Why it went

Its steps describe Cline in general (goals, codebase, models, MCP, approvals). Arbor has its own walkthrough,
*Try Arbor's example* (`ArborExample`, `walkthrough/arbor-*.md`), which shows what Arbor adds with a project and
recorded tasks to open. The Help command *Open Walkthrough* and the home screen's walkthrough button open that one now
(`src/core/controller/ui/openWalkthrough.ts`, `src/extension.ts`).

## Bringing it back

Move the step files back, put `walkthrough.json` back into `contributes.walkthroughs` in `apps/vscode/package.json`,
and point the two openers at `#ClineWalkthrough` again.
