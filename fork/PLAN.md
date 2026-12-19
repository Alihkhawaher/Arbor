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
5. **The fix-cline-model patches, in the source:** live settings, the cache fixes (keep old reads, stable
   system prompt, keep compacted chat, real token count), typed messages at the next step, forgiving edits,
   opening files from the chat, compaction settings, own system prompt, subagents and agent teams on.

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
| 1. Base: builds, own id | building the first `.vsix` |
| 2. Continue triggers | design read in the bundle; not started in source |
| 3. Session messaging | not started |
| 4. Session tree | not started |
| 5. fix-cline-model patches | not started |
