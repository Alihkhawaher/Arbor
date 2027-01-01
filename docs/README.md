# Arbor

Arbor is a management interface: the user manages agents in it, in VS Code, in the browser and in the terminal. It shows the projects,
the sessions in them and the sub sessions that those started; which model each one has, what it may do, what it did, and what waits for
an answer. The agents work on any server or provider the user has. Arbor is written without packages, and everything it knows stays on
the user's computer.

These pages say how Arbor behaves and why, for people and models that work on it. How to build, test and find your way in the code:
[src/README.md](../src/README.md).

| Page | About |
|---|---|
| [sessions.md](sessions.md) | Sessions and projects, sub sessions, messages between them, what waits, going back, the history, tasks that come along |
| [turn.md](turn.md) | What a model is told, how a turn runs, long chats, failures, what lies on the disk |
| [asking.md](asking.md) | Plan, Auto, Bypass and Secure, what asks and why, what is never done, what isn't covered |
| [tools.md](tools.md) | Files, search, commands, web pages, skills, checkpoints |
| [hooks.md](hooks.md) | The user's own commands before and after a call, with a message and at the end. Written for users, with two examples |
| [connect.md](connect.md) | MCP servers, connectors, the vault, pictures, speech and video |
| [media-api.md](media-api.md) | What a server for pictures, speech and video has to do, and what Arbor asks of it |
| [beside.md](beside.md) | The browser, session memory, timers, schedules, files, history |
| [models.md](models.md) | Providers, formats, thinking, speeds, the server's cache |
| [programs.md](programs.md) | The extension, `arbor web` and the terminal |
| [open.md](open.md) | Settled but not built, known limits, questions for the owner |

The look has its page beside its code: [src/page/LOOK.md](../src/page/LOOK.md).

## What Arbor wants to be

- **A place to manage agents.** Whatever is built has to help with one of these: to give work, to see it, to limit it, to judge it, to take
  it back. What only the agent needs (tools, connectors, its browser) serves that and doesn't lead.
- **No chat bots** (the owner, 2026-12-23), as in Slack, Discord, Telegram, WhatsApp, Google Chat or Linear: an agent needs to be managed, and
  a chat app is no good place for that. Who wants to reach Arbor from elsewhere builds an app of their own. Connectors are for what the
  agent uses, not a way to steer it.
- **Without friction.** Whoever uses it knows what they do. A question that is asked too often is answered without being read, so
  there are few, and each one counts. A net under a step (a checkpoint, the recycle bin) is better than a question before it.
- **Safe against mistakes, not against attackers.** What can't be taken back asks, always. That a model which means harm finds a way
  around a guard is known and accepted.
- **Any model, the user's own first.** A small local model gets the same tools and the same care as the largest one. Its cache is
  worth minutes, so a chat's beginning stays the same byte for byte.
- **Nothing hidden.** Every step stands in the chat, with what it did, how long it took and what it cost.
- **Private.** Nothing is counted, nothing about the user is sent. A model provider gets the chat, a server that the user added gets what
  is sent to it. The two search servers that come along, Exa's and Firecrawl's, are asked for their tools at the start and get the
  program's name and version.

## The rules of the code

1. **No packages.** Node's own modules and the browser do the work, the rest is written here, only as much as is used. `typescript`
   and the types of Node and VS Code are for developing only. Anything else needs the owner's yes.
2. **Lean.** Lines are a cost. Each part has a number of lines it may have (`src/check.ts`); who needs more says why first. No
   setting, option or layer that nobody asked for. One way to do a thing. A table in place of forty files. Take away before you add.
3. **Parts meet only in `src/api`.** None knows another one's inside, so each can be read, tested and replaced by itself.
   What several need, such as reading Markdown, is a small part of its own (`src/README.md`).
4. **Tested where it counts:** what it does, its edges, what broke before. No test needs the network, the real home folder or a
   window.
5. **Simple words**, in the code as on the screen. A comment says what the code can't.
6. **The repository is public:** no names, addresses, paths or keys in it.

## Arbor's folder

`~/.arbor`, one for all programs of a user. Several windows of VS Code and the terminal use it at the same time.

| | |
|---|---|
| `sessions/` | The list of all, and a folder for each: its chat, its numbers, the files that came with it, results too long for the chat, and in `inbox/` messages from other windows that it hasn't read yet |
| `history.jsonl` | What was done in all sessions, and what the user changed ([sessions.md](sessions.md)). It stays when a session is deleted |
| `trash/` | Deleted sessions, each as its whole folder. Nothing empties it |
| `pasted/` | Pictures and other files that were pasted into a message box |
| `version` | The newest Arbor that was here, so that the bell tells of each update once |
| `settings.json`, `projects.json`, `providers.json`, `allowed.json`, `models.json`, `sums.jsonl` | What their names say. No secret is in them |
| `untold.json` | What agents changed of the user's rules and shared skills in Bypass, until the user was told in the chat they write in next |
| `bypass.json` | Which sessions the user put into Bypass, a seal for each ([asking.md](asking.md)) |
| `oldnames.json` | Rules and skills under a name from before that the user was told of |
| `running/` | A file for each program that runs on this folder, as a sign that it lives |
| `hooks.json`, `hooks-allowed.json` | The user's hooks for every project, and which files of hooks they said yes to |
| `connect/` | The vault, MCP servers and what is kept of the connectors |
| `accounts/` | A folder for each sign-in of Arbor's own for a subscription, which Claude Code or Codex keeps for itself ([models.md](models.md)) |
| `connectors/`, `skills/` | The user's own, for every project |
| `checkpoints/` | Copies of files from before each message |
| `extras/` | Memory, timers, schedules, the bell's rows, the browser's profile and own rules |
| `tasks/`, `tasks-earlier/` | The folders of the tasks that come along, and what the run before left |

The JSON files may be edited by hand. When Arbor can't read one of them, as a comma is missing or it holds a list in place of an object, the
page and the terminal say which file it is and what is wrong with it, as soon as they need it. Until it is mended or moved away, Arbor
writes nothing to it, and what was read of it before counts on. The side bar of VS Code shows the sessions all the same, with the file named
above them until it is right again. Only what Arbor can find out again gives way to a new one: a broken `models.json` or `oldnames.json`
goes into a folder beside it, such as `models.json.broken/`.

The extension is `arbor.arbor`, its commands are `arbor.*`. These names stay, as users' settings and keys hang on them.
