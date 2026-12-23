# Arbor

Arbor is a **public** project of its own, built on Cline 4.1.30. What it adds and how far it is: `arbor/PLAN.md`.
How the code is laid out, built and tested: `AGENTS.md`. Read both first.

## Rules

- The repo is public. Nothing personal goes in it: no names, emails, PC names, local paths, server addresses,
  models of the owner's own setup. Commits use the GitHub no-reply email (set in `.git/config`; check
  `git log --format=%ae`).
- Pushing to this repo's `fork` branch needs no asking: the owner gave standing approval (2026-12-20). Before each
  push, gitleaks must pass and the diff must have nothing personal in it. Tags and releases still need the
  owner's word.
- **The rewrite** (the owner, 2026-12-23: "I do not want anything used in arbor from cline"): new code goes in `src/`, by the rules in
  `arbor/REWRITE.md`; the old folders only get fixes that can't wait.
- Work on the `fork` branch. Merge a Cline release by its tag (`git fetch upstream --tags`, `git merge vX.Y.Z`),
  never by `upstream/main`. Keep Cline's own code changes small and in place, so merges stay easy; new work goes
  in new files where it can.
- Arbor stands on its own (the owner, 2026-12-23): files and names in the code are plain, without "fork". A change in one
  of Cline's files is marked with an "Arbor:" comment (Apache 2.0 asks for changed files to be marked); Arbor's own files
  need none. What a "fork" still is: Cline's own `/fork` command and `session/fork-metadata`, the branch, and the folder
  `fork` in Arbor's storage on disk (connectors, timers, the example), which keeps its name so nobody's data moves.
- **Our own code before a package** (the owner, 2026-12-23: "I prefer rewriting, I do not want dependency"). Don't lean on
  well-known libraries: write the part Arbor really uses, with tests, and drop the package. That goes for big ones too, React
  included; a newer version of a package is no answer. A new package needs the owner's yes. What went and what is left:
  `arbor/PLAN.md`, "Few packages".
- A test beside a test of Cline's with the same name is `*.arbor.test.ts`.
- Files are LF (`.gitattributes`: `eol=lf`). Python on Windows writes CRLF unless told `newline="\n"`; check
  before committing.
- Toolchain: `bash arbor/setup-toolchain.sh` once, then `source arbor/env.sh` in every shell. It puts Bun 1.4.2,
  Node 24 and gitleaks in `.tools/` (ignored); the repo asks for Node 22 or later, and Cline's pre-commit
  hook needs gitleaks.
- Version: Cline's, with a two-digit build number at its end: `4.1.3001` is the first build on Cline 4.1.30, then
  `4.1.3002`; the first on 4.1.31 is `4.1.3101`. Raise it (`apps/vscode/package.json` and `bun.lock`) for every build
  that is installed or released.
- Build the `.vsix`: `bash arbor/build.sh` (about 5 minutes). Tests: see `AGENTS.md` (`bun run test:unit`).
  The extension's vitest runs only `src/sdk/**` and a few listed folders (`apps/vscode/vitest.config.ts`): put new
  tests there. After a change in `sdk/packages/*`, run `bun run build:sdk` before the extension's tsc or tests.
  The build leaves generated files in `apps/vscode/proto`: `git checkout -- apps/vscode/proto`.
- Real VS Code try-outs open windows that interrupt the owner: do them once, when all the work is finished and
  merged, not after each change. The same for full test suites: while working, only the tests a change touches.
- The extension is *Arbor*, id `arbor.arbor`. Its commands, views and context keys are `arbor.*` (`package.json`;
  the code takes the prefix from the package name, `src/registry.ts`, as Cline's Nightly does), so they never
  clash with the Marketplace Cline's. Its data is in `~/.arbor` and it has its own Hub, so both run side by side
  (`arbor/PLAN.md`, "Arbor's own folder"). A project's files have Arbor's names in the new program (the owner, 2026-12-23): `.arborignore`, `.arbor/skills`, and for rules only the usual `AGENTS.md` and `CLAUDE.md`; `.clinerules`, `.clineignore` and `.cline/` are read only by the old one. In Cline's code
  use `resolveClineDir()` (SDK, CLI) or `resolveArborDir()` (extension), never `~/.cline`; comments of Cline's that
  still say `~/.cline` mean this folder. Never test against the real folders:
  `source arbor/test-home.sh` after `env.sh`, before any test, gives a made-up home.
- License (the owner's decision, 2026-12-23): files that aren't in Cline 4.1.30 are Arbor's, under PolyForm Shield 1.0.0;
  Cline's files stay Apache 2.0, changed ones too. Root `LICENSE` says which is which and has both texts;
  `apps/vscode/LICENSE` is a copy of it. Keep Cline's text and notices, and mark what we changed ("Arbor:" comments,
  `arbor/`, the commit log).
  The Cline name and logo are not ours: the extension's name, icon and logos are Arbor's (`assets/icons/arbor*`,
  `webview-ui/src/assets/ArborLogo.tsx`). The chat's own wording still says "Cline" in places ("Cline wants to
  edit this file").
- What needed Cline's own service (account, ClinePass, cloud sessions, Marketplace, remote config), Cline's usage tracking and
  its working papers are removed (2026-12-23). Don't bring them back.
