# Asking

Arbor asks where a yes means something, and nowhere else: "Too many questions, and the user will disable all security" (the owner).
It guards against mistakes of a model. It is no wall against a program that means harm, which could do so in many other ways.

## Mode and asking

| | |
|---|---|
| **Plan** | The model looks and makes a plan. What isn't known to only read is refused, with the reason, and nobody is asked. *Carry out* changes to Act |
| **Act, Auto** | Reads what is in the folder and asks before the rest. "Don't ask again" makes the questions fewer |
| **Act, Bypass** | Asks only for what can't be taken back and what leaves this computer |

**Only the user switches between Auto and Bypass**, in the page or in the terminal. No tool, setting, file, variable or link can. A
new session is in Auto, and so is every session after Arbor was started again. A sub session begins as its parent is.

**A schedule's session** ([beside.md](beside.md), "Schedules") begins in Auto, always. Its message is the user's own words, so their lasting
yeses count in it. Nobody may be there: what it asks waits for the user.

## What asks

| | Auto | Bypass |
|---|---|---|
| Reading in the session's folder, or files the user gave | runs | runs |
| Reading elsewhere | asks; *again*: that folder | runs |
| Changing or deleting a file in the folder | asks; *again*: all of these, until the session ends | runs |
| Changing one elsewhere | asks; *again*: that folder | runs |
| A command known to only read | runs, when all its paths are in the folder | runs |
| Any other command | asks; *again*: its program and verb (`npm test`), in this project | runs |
| A command that takes away or writes over what a checkpoint can hold | asks as a command | runs, after a checkpoint |
| The same with files that can be built again (`dist`, `target`, `node_modules` ...) | asks as a command | runs |
| A branch, tag or stash that git still knows by its number | asks as a command | runs; the result names the number |
| **A loss without a copy**: ignored files, files outside the project, names that only the shell knows | asks each time | asks each time. A plain delete is told to use the recycle bin |
| **What nobody can call back**: a release, a merge, a published package, a bare `--force`, a remote branch, a database or disk emptied, something in a cloud deleted | asks each time | asks each time |
| **What goes out**: a push, a deploy, an upload | asks once in a session for each place, of a push for each branch there | the same |
| Arbor's own files, git's own (`.git`), the editor's settings | asks each time | asks each time |
| Another computer's files (`\\server\...`), read or changed by a tool or a command | asks each time | asks each time |
| Making, changing or removing a schedule by a model | asks each time, with the whole message, the times and the folder | the same |
| Web pages | runs; one in the user's own network asks | runs |
| An MCP tool that says it only reads | runs | runs |
| Another MCP tool | asks; *again*: this tool, for good | runs, unless it says it destroys, or says nothing and its name does |
| A connector's action that changes something / that destroys | asks; *again*: this action / asks each time | runs / asks each time |

A question names its reasons. *Allow*, *Don't ask again for ...* (it says for what), or a no with words, which the model gets. A
lasting yes that outlives the session stands in the settings, where it can be taken back. The switches there let all MCP tools or
all connectors through, but for what destroys.

**Words from elsewhere.** A turn that another session's or a program's words are in asks as in Auto, whatever the session is set to
([sessions.md](sessions.md), "Whose words count").

## Commands

A line is read as its shell would read it: PowerShell, Bash or cmd, with what stands in quotes, pipes and code given to another
shell. Two readers look at it.

- **Does it only read?** Only a plain form of known programs with known options passes; everything else is "not known". The list and
  its rules are `src/tools/reading/`, as data, with more than a thousand lines and their answers as tests. It is shared with another
  program, so a change is made in both.
- **What would it lose or send?** This one looks for the programs that delete, write over, publish and push, and for the files they
  mean. Files that may be lost are looked up: whether a checkpoint can hold them decides between a checkpoint and a question.

**Where a push goes.** The question names the repository and the branch that git would move there, by the settings that decide it
(`push.default`, `remote.pushDefault`, `branch.<name>.pushRemote`, a remote's `push`, `git -c`): on a branch made from `origin/main`, a
plain `git push` may go to `main`. A yes for one branch is none for another. When only git knows the branch, or the line changes branch
or settings before it pushes, it asks each time.

**Another computer.** On Windows a mere look at `\\server\share`, `//server/share` or `file://server/...` signs in there as the user. So a
command with such a name in it asks, whatever it does, and Arbor doesn't look there before the yes, nor follow a link that leads there.
Only the session's own folder is free, when it is on such a computer itself. A name that a program puts together as it runs isn't seen.

The look is taken again right before the command runs. If a reason came up meanwhile that the user didn't see, it doesn't run. A
command with more than 4,000 words always asks.

## Deleting

`delete_file` moves to the recycle bin and never past it. Before that it checks that the bin can take it: that the drive has one,
that it is on, that there is room. If not, the user is asked whether it may be gone for good. Whole drives, the user's main folders,
the system's folders and the session's own folder are never deleted.

## What isn't covered

- **No file is kept from the agent** (the owner, 2026-12-23: "use .gitignore alone"). Searches leave out what `.gitignore` names, but the
  agent can read such a file by its path, and what it reads goes to its model's provider. A secret belongs in the vault.
- A program that opens files by itself (`node script.js`) can change what it likes. So can an MCP server.
- A hook ([hooks.md](hooks.md)) can only make Arbor stricter. The user's yes is to `hooks.json` and
  the project's files that its commands name, as they are, in the shell that is set, not to what those load. One that looks at
  calls is never off without a word: when it can't do its work, or it or the shell was changed since the yes, each call that it is for
  asks. When another one is broken, the chat says so, and the work goes on.
- A connector's code can do whatever Node can. Its kinds and guards are its author's word.
- An alias, a git hook or a program of the same name earlier in `PATH` can make a known command do something else.
- Builds and tests run the project's own code. That is what they are for.
