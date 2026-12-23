Arbor is a fork of [Cline](https://github.com/cline/cline) 4.1.30 (Apache 2.0). This release adds projects, a provider
and model per session, and a count of the sub agents at work.

## Install

Download `arbor-4.1.30-2.vsix` below, then in VS Code: *Extensions* → `...` → *Install from VSIX...*, or

```
code --install-extension arbor-4.1.30-2.vsix
```

Arbor's id is `arbor.arbor`; its commands and views are `arbor.*`, so it never clashes with Cline's. Both use
`~/.cline/data` and the same Hub, so run one of them at a time.

**Upgrading from 4.1.30-1:** Arbor's id changed in this release, so VS Code sees it as a new extension. Uninstall
Arbor 4.1.30-1 in the *Extensions* view first, then install this one. Sessions, settings and keys stay: they are in
`~/.cline/data`. Chat tabs that were open are not reopened that first time.

## CLI

`arbor-cli-4.1.30-2-windows-x64.exe` below is Cline's CLI built on Arbor's engine (Windows x64; one file, nothing to
install). Save it as `arbor.exe` on your `PATH`: its command is `arbor`. `npm i -g cline` would install Cline's own CLI instead. For
another system, build it from the repo:

```
bash fork/setup-toolchain.sh
source fork/env.sh
bun install && bun run build:sdk
cd apps/cli && bun script/build.ts --single
```

## New in this release

- **Projects**: a name and a working folder. Every session started in a project works in its folder and is listed
  under it, with its sub sessions below. The **+** on a project starts a session there; right-click a project to
  rename it, change its folder or remove it; right-click a session to *Move to Project...*.
- **A provider and model per session**: click the model name in a chat to choose that session's provider and model.
  Only that session changes, and it keeps them after a reload. New sessions start with the model set in Settings.
- **Provider icons** on each session's row and tab: Claude, OpenRouter, OpenAI, Gemini, Cline, a house for a local
  server (LM Studio, Ollama, or any server on this computer or the local network) and a cloud for the rest.
- **Sub agents at a glance**: a number on a session counts its sub agents working now; a project shows how many of its
  sessions work. A session's name is blue while it works, yellow when it waits for you, red when it failed.
- **Fixed**: after VS Code restarts, a reopened session's sub agents were marked failed within seconds while they
  still worked. A sub agent is no longer listed as a session of its own.

Everything from [arbor-v4.1.30-1](https://github.com/Alihkhawaher/Arbor/releases/tag/arbor-v4.1.30-1) is still
there: a tab per session, sub tasks, a session's own working folder, reply to a selection, clickable files, photos,
videos and sound, checkpoints that heal.

The full list and how each works: [`fork/PLAN.md`](https://github.com/Alihkhawaher/Arbor/blob/arbor-v4.1.30-2/fork/PLAN.md).

SHA-256 of `arbor-4.1.30-2.vsix`: `dddc34dc8fe576ea99761b313a822b78d3f5b975bcff7fef5ca66b3cd3429934`  
SHA-256 of `arbor-cli-4.1.30-2-windows-x64.exe`: `526db0c944863691dca68b996f6f184cb80e8ada8708a6a0c24944c7f69eeb53`
