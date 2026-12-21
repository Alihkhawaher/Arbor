Arbor is a fork of [Cline](https://github.com/cline/cline) 4.1.30 (Apache 2.0). This release adds projects, a provider
and model per session, and a count of the sub agents at work.

## Install

Download `arbor-4.1.30-2.vsix` below, then in VS Code: *Extensions* → `...` → *Install from VSIX...*, or

```
code --install-extension arbor-4.1.30-2.vsix
```

Arbor's id is `alihkhawaher.arbor`; its commands and views are `arbor.*`, so it never clashes with Cline's. Both use
`~/.cline/data` and the same Hub, so run one of them at a time.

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

Everything from [arbor-v4.1.30-1](https://github.com/Alihkhawaher/cline-fork/releases/tag/arbor-v4.1.30-1) is still
there: a tab per session, sub tasks, a session's own working folder, reply to a selection, clickable files, photos,
videos and sound, checkpoints that heal.

The full list and how each works: [`fork/PLAN.md`](https://github.com/Alihkhawaher/cline-fork/blob/fork/fork/PLAN.md).

SHA-256 of `arbor-4.1.30-2.vsix`: `b7686e8e0658db286a703a5484bf55288296ff9e3deb9aee1a890710d4fa1218`
