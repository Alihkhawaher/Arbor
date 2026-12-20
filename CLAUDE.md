# Cline Fork

A **public** fork of cline/cline, built from the `v4.1.30` tag. What it adds and how far it is: `fork/PLAN.md`.
Cline's own instructions for this monorepo: `AGENTS.md` (toolchain, build, tests). Read both first.

## Rules

- The repo is public. Nothing personal goes in it: no names, emails, PC names, local paths, server addresses,
  models of the owner's own setup. Commits use the GitHub no-reply email (set in `.git/config`; check
  `git log --format=%ae`).
- Pushing to this repo's `fork` branch needs no asking: the owner gave standing approval (2026-12-20). Before each
  push, gitleaks must pass and the diff must have nothing personal in it. Tags and releases still need the
  owner's word.
- Work on the `fork` branch. Merge a Cline release by its tag (`git fetch upstream --tags`, `git merge vX.Y.Z`),
  never by `upstream/main`. Keep Cline's own code changes small and in place, so merges stay easy; new work goes
  in new files where it can.
- Files are LF (`.gitattributes`: `eol=lf`). Python on Windows writes CRLF unless told `newline="\n"`; check
  before committing.
- Toolchain: `bash fork/setup-toolchain.sh` once, then `source fork/env.sh` in every shell. It puts Bun 1.4.2,
  Node 24 and gitleaks in `.tools/` (ignored); the PC's own Node 23 has no prebuilt `better-sqlite3`, and Cline's
  pre-commit hook needs gitleaks.
- Build the `.vsix`: `bash fork/build.sh` (about 5 minutes). Tests: see `AGENTS.md` (`bun run test:unit`).
- The extension id is `alihkhawaher.claude-dev`, display name *Cline Fork*. Internal ids (`cline.*` commands
  and views) stay Cline's, so the Marketplace Cline must be disabled while the fork is enabled.
- Apache 2.0: keep `LICENSE` and the notices, and mark what we changed (this file, `fork/`, the commit log).
  The Cline name and logo are not ours: before the fork is offered for others to install, it needs its own
  name and icon.
