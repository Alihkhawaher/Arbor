# Arbor

A coding agent for VS Code, the browser and the terminal. It runs many sessions side by side, each with a model of its own, on any
server or provider the user has. It is written without packages, and everything it knows stays on the user's computer.

These pages say how Arbor behaves and why, for people and models that work on it. How to build, test and find your way in the code:
[src/README.md](../src/README.md).

| Page | About |
|---|---|
| [sessions.md](sessions.md) | Sessions and projects, sub sessions, messages between them, what waits, going back, tasks that come along |
| [turn.md](turn.md) | What a model is told, how a turn runs, long chats, failures, what lies on the disk |
| [asking.md](asking.md) | Plan, Auto and Bypass, what asks and why, what is never done, what isn't covered |
| [tools.md](tools.md) | Files, search, commands, web pages, skills, checkpoints |
| [connect.md](connect.md) | MCP servers, connectors, the vault, pictures, speech and video |
| [media-api.md](media-api.md) | What a server for pictures, speech and video has to do, and what Arbor asks of it |
| [beside.md](beside.md) | The browser, session memory, timers |
| [models.md](models.md) | Providers, formats, thinking, speeds, the server's cache |
| [programs.md](programs.md) | The extension, `arbor web` and the terminal |
| [open.md](open.md) | Settled but not built, known limits, questions for the owner |

The look has its page beside its code: [src/page/LOOK.md](../src/page/LOOK.md).

## What Arbor wants to be

- **Without friction.** Whoever uses it knows what they do. A question that is asked too often is answered without being read, so
  there are few, and each one counts. A net under a step (a checkpoint, the recycle bin) is better than a question before it.
- **Safe against mistakes, not against attackers.** What can't be taken back asks, always. That a model which means harm finds a way
  around a guard is known and accepted.
- **Any model, the user's own first.** A small local model gets the same tools and the same care as the largest one. Its cache is
  worth minutes, so a chat's beginning stays the same byte for byte.
- **Nothing hidden.** Every step stands in the chat, with what it did, how long it took and what it cost.
- **Private.** Nothing is counted or sent. A model provider gets the chat, a server that the user added gets what is sent to it,
  nobody else anything.

## The rules of the code

1. **No packages.** Node's own modules and the browser do the work, the rest is written here, only as much as is used. `typescript`
   and the types of Node and VS Code are for developing only. Anything else needs the owner's yes.
2. **Lean.** Lines are a cost. Each part has a number of lines it may have (`src/check.ts`); who needs more says why first. No
   setting, option or layer that nobody asked for. One way to do a thing. A table in place of forty files. Take away before you add.
3. **Parts meet only in `src/api`.** None knows another one's inside, so each can be read, tested and replaced by itself.
4. **Tested where it counts:** what it does, its edges, what broke before. No test needs the network, the real home folder or a
   window.
5. **Simple words**, in the code as on the screen. A comment says what the code can't.
6. **The repository is public:** no names, addresses, paths or keys in it.

## Arbor's folder

`~/.arbor`, one for all programs of a user. Several windows of VS Code and the terminal use it at the same time.

| | |
|---|---|
| `sessions/` | The list of all, and a folder for each: its chat, its numbers, the files that came with it, results too long for the chat |
| `settings.json`, `projects.json`, `providers.json`, `allowed.json`, `models.json`, `sums.jsonl` | What their names say. No secret is in them |
| `connect/` | The vault, MCP servers and what is kept of the connectors |
| `connectors/`, `skills/` | The user's own, for every project |
| `checkpoints/` | Copies of files from before each message |
| `extras/` | Memory, timers, the browser's profile |
| `tasks/`, `tasks-earlier/` | The folders of the tasks that come along, and what the run before left |

The extension is `arbor.arbor`, its commands are `arbor.*`. These names stay, as users' settings and keys hang on them.
