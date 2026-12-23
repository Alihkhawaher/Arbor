# Arbor

A management interface for agents, in VS Code, the browser and the terminal, written without packages. The user manages agents in it:
projects, sessions and sub sessions, which model each has, what it may do, what it did, what waits for an answer. What it is and how each
part behaves: `docs/README.md`. How the code is laid out, built and tested: `src/README.md`. Read both first.

## Rules

- The repo is public. Nothing personal goes in it: no names, emails, PC names, local paths, server addresses,
  models of the owner's own setup. Commits use the GitHub no-reply email (set in `.git/config`; check
  `git log --format=%ae`).
- Pushing to this repo's `fork` branch needs no asking: the owner gave standing approval (2026-12-20). Before each
  push, gitleaks must pass and the diff must have nothing personal in it. Tags and releases still need the
  owner's word.
- **Everything is our own** (the owner's decision, 2026-12-23): no code, text, prompt, name or look of another program.
  `node arbor/own-words.mjs` compares every file with the program that Arbor was once built on, and must find nothing.
- **Our own code before a package** (the owner, 2026-12-23: "I prefer rewriting, I do not want dependency"). Don't lean on
  well-known libraries: write the part Arbor really uses, with tests. A new package needs the owner's yes.
- **Lean**: `bun run check` holds each part to its number of lines, and to what it may use of the others.
- Files are LF (`.gitattributes`: `eol=lf`). Python on Windows writes CRLF unless told `newline="\n"`; check
  before committing.
- Toolchain: `bash arbor/setup-toolchain.sh` once, then `source arbor/env.sh` in every shell. It puts Bun, Node and
  gitleaks in `.tools/` (ignored) and turns on the commit hook.
- Version: `src/package.json`. Raise it for every build that is installed or released.
- Real VS Code try-outs open windows that interrupt the owner: do them once, when all the work is finished and
  merged, not after each change. The same for full test suites: while working, only the tests a change touches.
- Never test against the real `~/.arbor`: `source arbor/test-home.sh` after `env.sh`, before any try-out, gives a
  made-up home. `bun run test` has one by itself.
- The extension is *Arbor*, id `arbor.arbor`, its commands are `arbor.*`, its data is in `~/.arbor`. These names stay:
  users' settings, keys and data hang on them.
- A change in behaviour changes its page in `docs/`, in the same commit.
- License (the owner's decision, 2026-12-23): PolyForm Shield 1.0.0, `LICENSE`. What is from others stands in `NOTICE`.
- A project's rules are in `AGENTS.md` and `CLAUDE.md`, its skills in `.arbor/skills`. No other file of a project has a meaning of its own
  for Arbor, and none keeps something from the agent (the owner, 2026-12-23). Searches leave out what `.gitignore` names.
- Don't bring back an account, a marketplace, cloud sessions or usage tracking, and no chat bots: agents are managed in Arbor, and
  connectors are tools that they use, not a way to steer them (the owner, 2026-12-23).
