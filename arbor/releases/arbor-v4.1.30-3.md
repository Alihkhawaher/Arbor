Arbor is a fork of [Cline](https://github.com/cline/cline) 4.1.30 (Apache 2.0). This release makes long tasks hold
up: compaction that keeps your task, chats that stay fast, and pictures, speech and video from your own server.

## Install

Download `arbor-4.1.30-3.vsix` below, then in VS Code: *Extensions* → `...` → *Install from VSIX...*, or

```
code --install-extension arbor-4.1.30-3.vsix
```

Arbor's id is `arbor.arbor`; its commands and views are `arbor.*`, so it never clashes with Cline's. Both use
`~/.cline/data` and the same Hub, so run one of them at a time.

**Upgrading from 4.1.30-2:** install this one over it, then reload VS Code. **From 4.1.30-1:** uninstall Arbor
4.1.30-1 in the *Extensions* view first (its id was different). Sessions, settings and keys stay: they are in
`~/.cline/data`.

## CLI

`arbor-cli-4.1.30-3-windows-x64.exe` below is Cline's CLI built on Arbor's engine (Windows x64; one file, nothing to
install). Save it as `arbor.exe` on your `PATH`: its command is `arbor`. `npm i -g cline` would install Cline's own
CLI instead. For another system, build it from the repo:

```
bash fork/setup-toolchain.sh
source fork/env.sh
bun install && bun run build:sdk
cd apps/cli && bun script/build.ts --single
```

## New in this release

- **Compaction you can trust on long tasks.** When a chat nears the model's limit:
  - your own messages are kept word for word in the summary, so the task doesn't drift into a one-line goal;
  - a long tool loop no longer ends with "still exceeds the limit after compacting";
  - an earlier summary is no longer thrown away;
  - messages typed while it works are kept;
  - if a summary fails, comes back empty or is cut off, a simpler compaction takes over instead of nothing;
  - sub agents and teammates compact too, instead of failing at the limit;
  - the CLI uses the same compaction settings as VS Code;
  - the chat says why a compaction was skipped or fell back.

  The review behind it: [`fork/reviews/compaction-2026-12-21.md`](https://github.com/Alihkhawaher/Arbor/blob/arbor-v4.1.30-3/fork/reviews/compaction-2026-12-21.md).
- **Long chats stay fast.** Each update to the chat now carries only what changed (about 5 KB instead of the whole
  chat, which was 6 MB at 2,000 messages). A streamed word redraws only the last row. In a 550-step task the chat
  page went from busy 57 s of every 63 to no freezes. Numbers: [`fork/reviews/long-chat-speed-2026-12-21.md`](https://github.com/Alihkhawaher/Arbor/blob/arbor-v4.1.30-3/fork/reviews/long-chat-speed-2026-12-21.md).
- **Pictures, speech and video from your own server.** With an OpenAI Compatible provider the model can make and
  change pictures, turn text into speech, transcribe or translate sound, and make videos, through the server's
  `/images`, `/audio` and `/videos` endpoints. Choose a model for each under *Media models* in the OpenAI Compatible
  settings. Files go to the session's `media` folder and play in the chat. (VS Code only for now.)
- **The model tests its work end to end** before calling it done: the system prompt now tells it to build, run and
  go through the real flow, and to say what it could not check. If you use your own system prompt file
  (`settings/fix-cline-system-prompt.md`), add the same line there.

Everything from [arbor-v4.1.30-2](https://github.com/Alihkhawaher/Arbor/releases/tag/arbor-v4.1.30-2) is still
there: projects, a provider and model per session, provider icons, the sub agent count, a tab per session, sub
tasks, reply to a selection, clickable files, photos, videos and sound, checkpoints that heal.

The full list and how each works: [`fork/PLAN.md`](https://github.com/Alihkhawaher/Arbor/blob/arbor-v4.1.30-3/fork/PLAN.md).

SHA-256 of `arbor-4.1.30-3.vsix`: `71f1a242190bc83c7b5b0f93a5a2e4f67e7d7101ef38f857bff2f5da30d9cf93`  
SHA-256 of `arbor-cli-4.1.30-3-windows-x64.exe`: `ea98ef9a0e5c8f68827eaf4f331bc4d38d104cf4250a2b719e540745a354b793`
