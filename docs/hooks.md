# Hooks

A hook is a command of yours that Arbor runs by itself at a set moment: before an agent uses a tool, after it did, when you send a
message, and when the agent wants to end. With it you can format every file that was edited, refuse a command, or have the agent go on
until the tests pass.

Hooks can make Arbor stricter, never looser. No hook can answer a question for you.

## Two examples

All three files belong in `.arbor/` in your project. They need Node; a hook can be written in anything that your computer runs.

`.arbor/hooks.json` says what runs when:

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "run_shell_command", "hooks": [{ "type": "command", "command": "node .arbor/no-force.mjs" }] }
    ],
    "PostToolUse": [
      { "matcher": "edit|write", "hooks": [{ "type": "command", "command": "node .arbor/format.mjs", "timeout": 30 }] }
    ]
  }
}
```

**Refuse a command.** `.arbor/no-force.mjs` stops a forced push. Exit code 2 says no, and the agent reads the reason:

```js
import { readFileSync } from "node:fs";

const { tool_input } = JSON.parse(readFileSync(0, "utf8"));
if (/\bgit\b.*\bpush\b.*(--force|-f\b)/.test(tool_input.command)) {
	console.error("No forced push here: say what is wrong with the branch.");
	process.exit(2);
}
```

**Format a file after an edit.** `.arbor/format.mjs` runs the Prettier 3 that the project has installed:

```js
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const { tool_input } = JSON.parse(readFileSync(0, "utf8"));
execFileSync(process.execPath, ["node_modules/prettier/bin/prettier.cjs", "--write", "--ignore-unknown", tool_input.file_path]);
```

With the next message Arbor shows you both commands and asks whether they may run.

## Where the files are

- `.arbor/hooks.json` in a project: in the session's folder, and in each folder above it up to the repository's root.
- `~/.arbor/hooks.json`: your own, for every project.

All that are there count, side by side. A turn uses them as they were when it began.

A hook runs **in the session's folder**, also when its file is further up. If your sessions work in folders within the project, give the
script's path so that it is found from there.

## Your yes

In Auto and Secure nothing in such a file runs before you said yes to it. Arbor shows every command in full, with the project's files that it
names, and asks: *Run them* or *Not now*. It does so for your own file too.

**In Bypass hooks run without that question**, a project's as well as your own, also after a change. No yes is kept from there: a session in Auto asks
as if they had never run. A *Not now* that you gave in this session still counts. When you choose Bypass while the question stands, it goes away and they run.

Your yes is to `hooks.json` and to these files **as they are now**. When one of them changes or is gone, `no-force.mjs` for example, Arbor
asks again before the hook runs, also in the middle of a turn. When it is back as it was, your yes still counts. Arbor can't see further
than that:

- What a script loads, such as another module or a package, may change without a question.
- So may a file outside of the project, such as a script beside your own `~/.arbor/hooks.json`.
- A script that the command doesn't name by its path isn't seen: what `npm test` runs, or `check.py` in `cd tools && python check.py`.

The question names the files that it covers. Don't name a file in the command that changes all the time, such as the hook's own log, or
Arbor asks each time. Writing to one with `> file` is fine.

It counts for the shell that was set then, too: the same line can do something else in another shell, or nothing at all, and a guard would
let everything through. When you choose another shell for commands, Arbor asks again before the hooks run in it. With the old shell back,
the old yes counts. A hook that names its own `shell` always runs in that one, whatever is set.

So look at the scripts of a project that isn't yours before you say yes.

*Not now* counts for this session and those it starts, until one of the files or the shell changes. What it does depends on whether
you had said yes before:

- **Never a yes:** the work goes on without these hooks.
- **A yes before, and the files or the shell changed since:** a `PreToolUse` hook isn't switched off by that. Until you say yes to
  it again, Arbor asks you about each call that it is for, in Bypass too. The other hooks don't run.

When a `hooks.json` that you said yes to is gone, can't be read or has no hooks any more, nothing of it runs, and the chat says so once.
The same goes for a single hook that is taken out of the file, but the chat doesn't name it: Arbor shows you the file as it is now.

`arbor -p` has nobody to ask. There only those run that you said yes to before, as they were then. When a `PreToolUse` hook with a yes was
changed since, or can't do its work, the calls that it is for are refused, also those that `--allow` names, and Arbor says which hook it
is and why. Say yes to it in a session where you can be asked, or mend it, and the script goes as before.

## The four moments

| Event | Runs | Exit code 2 |
|---|---|---|
| `PreToolUse` | Before a tool is used, and before you are asked about it | It isn't used. The agent gets the reason |
| `PostToolUse` | After a tool did its work, not when it failed or only gave the agent what to read first | What was done stays. The reason stands beside the result |
| `UserPromptSubmit` | With each message, before the model gets it | The model never gets it. You still see it in the chat. When nothing else waits, the turn ends |
| `Stop` | When the agent wants to end | It goes on, with the reason. After three times in a row it ends all the same, until you write again |

`matcher` says for which tools the first two run:

- Nothing, `""` or `"*"`: for every tool.
- Names, with `|` or a comma between them: for these, as whole names.
- Anything else is a regular expression that may fit anywhere in the name, such as `^browser_`.

Tools have Arbor's own names: `read_file`, `edit`, `write_file`, `delete_file`, `run_shell_command`, `grep_search`, `glob`, `web_fetch`.
Other names that a tool answers to fit as well, such as `write` or `bash`. Small and capital letters are alike.

`timeout` is in seconds. Without it a hook has 60. When its time is up, or when you stop the turn, it ends with all it started.

`shell` is `"bash"` or `"powershell"`: the shell that the command is written for. Without it a hook runs in the one that is set for the
agents' commands. Name it for a command that only one of them understands. On Windows `"bash"` is Git Bash.

## What a hook gets

One JSON object on its standard input:

| Field | |
|---|---|
| `session_id`, `cwd`, `hook_event_name` | The session, its folder, the event |
| `permission_mode` | `default`, `plan` or `bypassPermissions` |
| `tool_name`, `tool_input` | For the two about tools: the tool's own name, and its arguments under their own names, such as `file_path` or `command`, whatever the model wrote |
| `tool_files` | For the same two: the files that the call changes, as whole paths. Missing when that isn't known, as it may be with a command. Claude Code doesn't have it |
| `tool_response` | For `PostToolUse`: `text` and `files` |
| `prompt` | For `UserPromptSubmit`: the message |
| `stop_hook_active` | For `Stop`: whether a hook had the agent go on just before |

A `file_path` may count from the session's folder on. As the hook runs there, it can use it as it is.

## What a hook answers

- **Exit code 0:** go on. What a `UserPromptSubmit` hook prints goes to the model with the message, up to 10,000 characters.
- **Exit code 2:** no, as in the table above. The reason is what it writes to its error output.
- **Anything else:** another code, its time is up, or its shell isn't there. Then the hook did not do its work.
  - A `PreToolUse` hook did not look at the call, so **Arbor asks you about it**, and says what went wrong. In Bypass it does so only for a guard of
    yours, from your own file or with a yes that you gave once; of any other the chat says so, as below. In that question
    you can also say yes for this guard while it fails in the same way, until the session ends. In Claude Code such a call goes through.
  - With the other hooks the chat says so once, and the work goes on as if the hook weren't there.

A hook can also end with 0 and print a JSON object:

```json
{ "hookSpecificOutput": { "permissionDecision": "ask", "permissionDecisionReason": "This touches the customers' table." } }
```

| Field | For | |
|---|---|---|
| `hookSpecificOutput.permissionDecision` | `PreToolUse` | `deny` refuses the call, `ask` has Arbor ask you, in Bypass too. `allow` does nothing. The reason is in `permissionDecisionReason` |
| `decision`: `"block"` | All | No, as exit code 2, with the `reason` |
| `continue`: `false` | All | No, with the `stopReason`, and around a tool the turn ends after the calls that were asked for with it. A `Stop` hook lets the agent end |
| `hookSpecificOutput.additionalContext` | `UserPromptSubmit`, `PostToolUse` | The model reads it with the message or the result |
| `systemMessage` | All | The chat shows it to you, once |

The JSON itself never goes to the model. When Arbor doesn't know a field or a value in it, or can't read it, a `PreToolUse` hook did not do its
work: Arbor asks you about the call, as above. Of the other hooks the chat names what was passed over, once.

## Good to know

- The form is Claude Code's, but not all of it. What Arbor doesn't know it leaves out and names in the chat. A hook with `args`,
  `if` or another `shell` than the two doesn't run at all, as it would do something else than was meant. Tools have other names
  here, so matchers and scripts need a look.
- The shell that is set is PowerShell on Windows, unless you chose another one, and Bash elsewhere. PowerShell only prints a
  program's path in quotes; to run it, write `&` before it. A hook written in PowerShell itself reads its input with
  `[Console]::In.ReadToEnd()`, as `$input` is empty.
- Each hook starts a shell of its own. On Windows that alone takes from a third of a second (Git Bash) to one or two (PowerShell 5.1),
  before every call that its matcher fits. So give a matcher where you can. Hooks for the same moment run side by side.
- A hook is a program of yours and can do whatever a program can.
- An agent that writes, moves or deletes `.arbor/hooks.json` has to ask you each time, but in Bypass.
- When an agent changes a file that your yes covers, that call runs alone, and no hook of any session in the same window runs meanwhile.
  That holds for changes that Arbor knows of beforehand. It doesn't for those of a script that the agent runs, of another program, or of
  a session in a second window: a hook that begins at that very moment may run the changed file without your yes.
- It is a guard against mistakes, not a lock. An agent can write the same command in a way that your pattern doesn't know.
