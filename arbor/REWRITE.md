# The rewrite

The owner (2026-12-23): "I do not want anything used in arbor from cline"; "full rewrite but leaner code, purge all unnecessary code
and drop 99% of outside libs"; "do not reuse cline design, take inspiration from arbor rust, I want complete disconnect".

What was left of Cline 4.1.30 that day: about 324,000 lines of code in 1,529 files, 233,000 lines of tests and 272,000 generated
ones, beside 36,000 lines of Arbor's own; and 1,260 packages. The new program is written beside it in `src/`. The old folders
(`apps/`, `sdk/`, `patches/`, `scripts/`) stay as they are until the new one does their work, and then go in one commit.

## Rules

1. **Nothing of Cline's.** No code, text, prompt, name or look. Don't open a file that is in Cline (`git cat-file -e v4.1.30:<path>`
   says so). What the program must do is in this file, in `arbor/PLAN.md`, and in the files of Arbor's own (below). Whoever needs
   to know how something behaves and finds it nowhere asks the coordinating session.
2. **Arbor's own files may move over**: `git diff --name-only --diff-filter=A v4.1.30 fork` lists what was not in Cline, by path. A file
   there may still have been cut out of one of Cline's (renamed, split), so read it critically, and make it leaner on the way.
3. **Three packages, for development only**: `typescript`, `@types/node`, `@types/vscode`. None in what is shipped. Bun bundles and tests,
   Node's own modules do the rest. Anything else needs the owner's yes.
4. **Lean.** Lines are a cost. Every part has a limit; a part that needs more says why first. No setting, option or layer that nobody
   asked for. One way to do a thing. A table instead of forty files. Delete before adding.
5. **Tested where it counts**: behaviour, edge cases, what broke before. Tests need no network, no real home folder and no window.
6. **Parts meet only in `src/api`.** Each session writes in its own folders. Who needs a change in the contract asks for it.
7. Public repository: nothing personal. Plain names, simple words, files with LF. Commits small, with explicit paths.

## Parts

| Folder | What | Lines at most, tests apart |
|---|---|---|
| `src/api` | the contract: events, sessions, tools, models, settings | 900 |
| `src/net`, `src/models` | HTTP and streams; every model provider, as a table over five formats | 3,500 |
| `src/engine` | the loop, compaction, prompt and rules, sessions on disk, projects, settings, stats, sub tasks | 5,000 |
| `src/tools` | files, search, edit, commands and their guard, checkpoints, web pages, skills | 5,000 |
| `src/connect` | MCP, connectors, media, the vault | 5,000 |
| `src/extras` | session memory, the browser, timers | 3,500 |
| `src/view` | the runtime that draws (from `sdk/packages/view`) | 2,800 |
| `src/page` | the look, its parts, the chat, settings and every other screen | 7,500 |
| `src/vscode` | the extension: tabs, side bar, panels, changes of files, moving the old data over | 3,000 |
| `src/cli` | the command line program, and the page in a browser (in place of the Hub) | 2,500 |

`src/view` is there already. The page is one and the same in VS Code and in a browser.

## The look

The Rust Arbor's: a turn grows down a thin line, each step is one line of text with one mark, the answer is plain text beside it.
Marks: grey dot done, green ring working, amber diamond waits for you, red cross failed. One accent, leaf green; amber only for what waits,
red only for what failed. An approval is answered where it stands. Numbers that matter: read and write speed, what the cache gave,
how full the context is. In VS Code the ground and the text take the theme's colours; the accent and the marks are Arbor's.
`src/page/look.css` and `src/page/LOOK.md` say it exactly.

## Kept names

The new Arbor is version **5.0.0** (the owner, 2026-12-23): numbers of its own, no longer Cline's with two digits more.

The extension's id (`arbor.arbor`), its data folder `~/.arbor`, commands `arbor.*`. Old chats, projects, settings, keys and vault are moved
over once, by a reader of the old files written from what they look like on disk; the old ones stay where they are.

## Not taken over

The `cline` provider and every address of Cline's, the JetBrains bridge and its protobuf services, the plugin system, Mermaid,
the terminal program's full-screen interface as it was, settings nobody uses. The chat bots of the command line program (Slack,
Discord, Telegram, WhatsApp, Google Chat, Linear) aren't taken over either (the owner, 2026-12-23): an agent needs to be managed, and a chat
app is no good place for that. Who wants to reach Arbor from elsewhere builds an app of their own; connectors are for what the agent uses.

## Order

1. The contract; the look and its parts on made-up data.
2. Models, engine, tools, connect, extras side by side, each against the contract; the chat screen.
3. The extension and the command line program around them; settings and the other screens.
4. The whole program tried in VS Code, reviewed, then the old folders go, with Part 2 of `LICENSE`.

## To mind while writing the tools

- The guard's reading lists are shared with the Rust Arbor as data; take over its newest ones, not the lists in the old folders.
- The old guard takes seconds on a command with thousands of repeats (`PLAN.md`): the new one's time must grow with the length only.
- cmd takes a quoted `"cd"` for a name, not for its own command: in `cmd /c '"cd" src & del .env'` the delete happens in the folder
  where it started. A test for it.
- A command is looked at whole: a `--force` far behind its `git push` counts. One of more than 4,000 words always asks.
- Look at a path again right before a delete runs, not only when it was asked.
- Open, for the owner: whether the model's commands run in Git Bash where it is installed, else in PowerShell, as in the Rust Arbor.

## Added on the way

- **Task templates that ship with Arbor** (the owner, 2026-12-23, through the Rust Arbor's session): one project, for now named "Health Check", with
  two tasks, "Check my PC" for Windows and "Check my Linux" (over
  ssh, or WSL). Each is a small folder with a guide (what a finding means, the fix, its undo, what is never done), a script that only looks, and
  a first message. The agent looks, shows a table, asks which to fix, fixes one at a time and looks again. They start in Auto, never in Bypass. The
  files are the same in both Arbors and are taken over unchanged; `look.sh` keeps its LF in the package.
- **"This PC"**: a quick look at each start, quiet when all is well, and a page for it. After the templates.
- Opening the list of approvals must not move the chat away from its end (the old page does).
- **The old session memory** (the owner, 2026-12-23): entries of sessions that were deleted don't come over by themselves. The memory's page says
  how many there are, with a button that brings them over at any time. The old file is only read.
- **Exa's server** may be asked for its tools at the very first start, before the user does anything (the owner, 2026-12-23): the first chat has web
  search then. Only the program's name and version are sent; without a network it costs no time and shows no error.
- **No files of Cline's in a project** (the owner, 2026-12-23): rules are `AGENTS.md` and `CLAUDE.md`, skills `.arbor/skills` (and `.agents/skills`,
  `.claude/skills`). `.gitignore` alone says what searches and lists leave out; the agent can still read such a file by its path, and no file keeps
  one from it. `.clinerules`, `.clineignore` and `.cline/` are no longer read. Where a project still has one, the chat says so once; Arbor renames
  and deletes nothing by itself.
- **Hooks** (the owner, 2026-12-23: before the first installation): the user's own commands that run by themselves, in Claude Code's form, `.arbor/hooks.json`
  in a project and `hooks.json` in Arbor's data: `PreToolUse`, `PostToolUse`, `UserPromptSubmit`, `Stop`; JSON on stdin; exit 2 blocks, and stderr
  is the reason for the model. A file runs only after the user's yes to exactly this text. A hook can make Arbor stricter, never looser. Workflows
  aren't taken over: a skill does the same.
