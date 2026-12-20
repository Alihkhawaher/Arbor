# Cline Fork: plan

A public fork of [cline/cline](https://github.com/cline/cline) (Apache 2.0), built from the `v4.1.30` release.
It adds to the VS Code extension what Cline's engine half has and VS Code doesn't show, plus what neither has.

Branches: `fork` is ours (based on the `v4.1.30` tag); `upstream/main` is Cline's. A Cline release is merged into
`fork` by tag, never by its moving `main`.

## Goals

1. **Base.** The fork builds into its own `.vsix` (`alihkhawaher.claude-dev`, display name *Cline Fork*). The
   Marketplace never updates it over Cline's. Behaviour is exactly Cline 4.1.30's.
   The Marketplace Cline must be disabled while the fork is enabled: both contribute the same `cline.*` commands and
   views, and both use `~/.cline/data` and the same Hub daemon.
2. **Continue triggers.** A session carries on by itself when what it waits for is done:
   - a long command is left running instead of being killed (in `backgroundExec` mode Cline kills every command
     after 30 s), and its session gets a message when it ends, starting a new turn if the session is idle;
   - a subagent or teammate run that ends wakes the session that started it;
   - the model can ask to be continued at a time, or after a delay ("look again in 10 minutes").
3. **Session messaging, both ways.** The user sends a message into any session (running, idle, subagent); agents
   send messages to other sessions. A message to an idle session starts a turn.
4. **Session tree** in the chat panel: root sessions with their subagents, teammates and running jobs, each with
   its status; open one, or send it a message.
5. **Every fix-cline-model fix, built in and on by default:** live settings, the cache fixes (keep old reads,
   stable system prompt, keep compacted chat, real token count), typed messages at the next step, forgiving
   edits, opening files from the chat, compaction settings, own system prompt, subagents and agent teams on.
   fix-cline-model's `.pyw` is for patching the official Cline; the fork needs no patching at all. A fix that has
   a switch there keeps a setting here, but its default is on. This comes before steps 3 and 4: until it is
   done, moving from the patched official Cline to the fork loses the fixes.

## What Cline 4.1.30 already has (see `sdk/ARCHITECTURE.md`, `sdk/DOC.md`)

- Child sessions: subagent and team-task sessions are stored with their root (`session.list { rootOnly }`); the
  desktop app draws subagent trees from them.
- Subagents (`spawn_agent`), agent teams (`team_spawn_teammate`, `team_run_task`, `team_await_runs`, …) and team
  messaging (`team_send_message`, `team_broadcast`, `team_read_mailbox`).
- `session.resume` and `session.send_input` on the Hub.
- Detached commands in core (`run.proceed_while_running`), with output in a file and an exit line when they end;
  VS Code terminal mode detaches after 300 s. Nothing tells the session when a detached command ends.
- File-based schedules and event triggers (`~/.cline/cron/`, `CronService`): each run starts a new session.

## Status

| Step | State |
|---|---|
| 1. Base: builds, own id | done: `.tools/cline-fork-4.1.30.vsix` builds; installed in VS Code 2026-12-20, not yet tried |
| 2. Continue triggers | commands: written and unit-tested, not yet tried in VS Code. Agent runs and timers: not started |
| 3. Session messaging | not started |
| 4. Session tree | not started |
| 5. fix-cline-model fixes, on by default | done in the source, unit-tested; not yet tried in VS Code. See "Fixes built in" |

## Fixes built in

Every fix fix-cline-model's `.pyw` patches into the official Cline is in the fork's source, on by default. The
fork reads the same settings file the `.pyw` writes, `<Cline data folder>/settings/fix-cline-patches.json`
(`readForkSettings` in `@cline/shared/storage`), so the `.pyw`'s Model and System prompt tabs work for the fork too.
A fix is on unless the file says `false`; the file is read again when it changes. Tests that check Cline's own
behaviour run with every fix off (`useForkSettings()` in `sdk/packages/core/src/fork-test-settings.ts`); each fix
has its own `*.fork.test.ts`.

| Fix | Switch (`cache.*`) | Where |
|---|---|---|
| Compaction settings: compact at, cut down to, a compact you ask for, window for a model without one | `compaction.*` | `CoreCompactionConfig`, `compaction.ts`; passed in by `cline-session-factory.ts` and `sdk-compaction.ts` |
| Compact by the server's real token count | `realTokens` | `resolveRealTokenFactor` in `compaction.ts`; cached tokens from `agent-runtime.ts` |
| A message typed while Cline works goes in at its next step | `sendSoon` | `consumeSteer` in `pending-prompt-service.ts` |
| Old file reads stay as they were | `keepOldReads` | `buildForApi` in `message-builder.ts` |
| Same system prompt every day and in plan and act; date and mode on each message; same tools in plan mode, the plan-mode guard refuses edits | `stablePrompt` | `buildClineSystemPrompt` (`stablePrompt`), `formatModePrompt`, `message-builder.ts`, `runtime-builder.ts`, `command-guard-extension.ts` |
| Your own system prompt (`settings/fix-cline-system-prompt.md`) | none | `buildClineSystemPrompt` (`customTemplate`), `readForkSystemPrompt` |
| The compacted chat goes on after editing a message or restoring a checkpoint | `keepCompacted` | `fitSessionCompactionState`, `sdk-keep-compacted.ts` |
| Forgiving edits (line numbers, spaces at line ends, indentation; closest lines when nothing matches) | none | `lenient-replace.ts`, both editors |
| Opening a file from the chat (the chat's folder first; images and PDFs in VS Code's viewer) | none | `open-file.ts`, `openFileRelativePath.ts` |
| Live settings (globalState.json and models.json changed outside VS Code) | none | `fork-live-settings.ts`, `ClineFileStorage.reloadIfChanged`, `StateManager.syncGlobalStateFromDisk` |
| Subagents and agent teams on | `subagentsEnabled` (Features page), `agentTeams` | `cline-session-factory.ts`, `state-keys.ts` |

Not yet: the fork's own settings page for these switches (the `.pyw` writes them for now). The `.pyw` shows
subagents and agent teams as off when its file says nothing, while the fork has them on.

## Continue triggers: how they work

- `sdk/packages/core/.../executors/bash.ts`: `createShellExecutor` takes `detachOnTimeout` (at the timeout, a
  command that can be detached is left running, its output going on to the detached log, instead of being
  killed) and `onDetachedExit` (called once when a detached command ends, after its log is complete).
  Tests: `bash.detach-on-timeout.test.ts`.
- `apps/vscode/src/sdk/vscode-run-commands-tool.ts`: in `backgroundExec` mode a command gets
  `BACKGROUND_COMMAND_DETACH_MS` (120 s) and is then left running; the tool's own deadline is 30 s later, so
  the detach always wins. Cline killed every command there after 30 s. "Proceed While Running" works in this
  mode too. In `vscodeTerminal` mode Cline already detached after 300 s; its log now reports its end.
- `SdkForegroundCommandCoordinator.commandEnded` → `SdkContinueTriggers` (`sdk-continue-triggers.ts`): the
  task gets "[Continue trigger] A command you left running has ended", with the command, how it ended and
  its log. Queued while a turn runs or waits on the user (it never answers an approval), a new turn when the
  task is idle, the task resumed when it has no live session. For a task not displayed, the message waits
  (in `<global storage>/fork/continue-triggers.json`), a notification offers *Open task*, and it goes in
  when the task is shown.
- VS Code keeps one live session, the displayed task. Running other sessions in the background is step 3/4.
