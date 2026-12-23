# Arbor: plan

Arbor is a public fork of [cline/cline](https://github.com/cline/cline) (Apache 2.0), built from the `v4.1.30` release. Arbor's own files are under PolyForm Shield 1.0.0 since 4.1.3003 (`LICENSE`).
It adds to the VS Code extension what Cline's engine half has and VS Code doesn't show, plus what neither has.

Branches: `fork` is ours (based on the `v4.1.30` tag); `upstream/main` is Cline's. A Cline release is merged into
`fork` by tag, never by its moving `main`.

## Goals

1. **Base.** It builds into its own `.vsix`: *Arbor*, id `arbor.arbor`, its own icon, and `arbor.*`
   commands and views, so it never clashes with the Marketplace Cline's. Behaviour is Cline 4.1.30's.
   Its data is in `~/.arbor` and it has its own Hub, so both run side by side (see "Arbor's own folder").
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
   fix-cline-model's `.pyw` is for patching the official Cline; Arbor needs no patching at all. A fix that has
   a switch there keeps a setting here, but its default is on. This comes before steps 3 and 4: until it is
   done, moving from the patched official Cline to Arbor loses the fixes.

## What Cline 4.1.30 already has (see `sdk/ARCHITECTURE.md`)

- Child sessions: subagent and team-task sessions are stored with their root (`session.list { rootOnly }`); the
  desktop app (Cline's) draws subagent trees from them.
- Subagents (`spawn_agent`), agent teams (`team_spawn_teammate`, `team_run_task`, `team_await_runs`, …) and team
  messaging (`team_send_message`, `team_broadcast`, `team_read_mailbox`).
- `session.resume` and `session.send_input` on the Hub.
- Detached commands in core (`run.proceed_while_running`), with output in a file and an exit line when they end;
  VS Code terminal mode detaches after 300 s. Nothing tells the session when a detached command ends.
- File-based schedules and event triggers (`~/.arbor/cron/`, `CronService`): each run starts a new session.

## Status

| Step | State |
|---|---|
| 1. Base: builds, own name, id and icon | done: `.tools/arbor-4.1.30.vsix` builds |
| 2. Continue triggers | commands, agent runs and `continue_later` timers: written and unit-tested, not yet tried in VS Code |
| 3. Session messaging | user to any session (Sessions view), agent to agent (`send_to_session`): written and unit-tested, not yet tried in VS Code |
| 4. Session tree | the *Sessions* view under the chat, with background sessions: written and unit-tested, not yet tried in VS Code |
| 5. fix-cline-model fixes, on by default | done in the source, unit-tested; not yet tried in VS Code. See "Fixes built in" |

## Fixes built in

Every fix fix-cline-model's `.pyw` patches into the official Cline is in Arbor's source, on by default.
Arbor reads a settings file of the same name and form as the one the `.pyw` writes, `~/.arbor/data/settings/fix-cline-patches.json`
(`readArborSettings` in `@cline/shared/storage`). Since Arbor has its own folder, the `.pyw` writes Cline's file and not
this one: its values are copied at the first start, later changes there don't reach Arbor.
A fix is on unless the file says `false`; the file is read again when it changes. Tests that check Cline's own
behaviour run with every fix off (`useArborSettings()` in `sdk/packages/core/src/test-settings.ts`); each fix
has its own test.

| Fix | Switch (`cache.*`) | Where |
|---|---|---|
| Compaction settings: compact at, cut down to, a compact you ask for, window for a model without one; a ratio typed as a percent (90) reads as 0.9, each kept to 0.1–0.98 | `compaction.*` | `CoreCompactionConfig`, `compaction.ts`, `compaction-settings.ts`; passed in by `cline-session-factory.ts` and `sdk-compaction.ts`, and for the CLI and delegated agents by `mergeArborCompactionSettings` (`local-runtime-host.ts`, `runtime-builder.ts`, the CLI's `interactive/compaction.ts`) |
| Compaction fixes from the review of 2026-12-21 (`arbor/reviews/compaction-2026-12-21.md`): basic compaction keeps an earlier summary (and works with no typed message left); subagents and teammates compact, state in memory; the summary carries the user's messages word for word; messages typed mid-turn are kept; realTokens is set against the compacted request and tries the input count alone first; a failed or cut-off summary falls back to basic; the kept tail grows with the window; the compaction row says why it skipped, marks a fallback and shows overflow recovery | none | `basic-compaction.ts`, `agentic-compaction.ts`, `compaction-shared.ts`, `compaction.ts`, `compaction-settings.ts`, `delegated-compaction.ts`, `agent-runtime.ts` (`typedMidTurn`), `message-translator.ts`, `CompactionRow.tsx`, the CLI's `compaction-status.ts`, `events.ts` and `use-agent-events.ts` (a subagent's compaction is not shown as the lead's); tests in `compaction.arbor.test.ts`, `delegated-compaction.test.ts`, `delegated-agent.test.ts`, `compaction-notices.test.ts`. Not done: a summariser that reuses the cache; a notice for a stale saved state; subagent compaction shown in VS Code |
| Compact by the server's real token count | `realTokens` | `resolveRealTokenFactor` in `compaction.ts`; cached tokens from `agent-runtime.ts` |
| A message typed while Cline works goes in at its next step | `sendSoon` | `consumeSteer` in `pending-prompt-service.ts` |
| Old file reads stay as they were | `keepOldReads` | `buildForApi` in `message-builder.ts` |
| Same system prompt every day and in plan and act; date and mode on each message; same tools in plan mode, the plan-mode guard refuses edits | `stablePrompt` | `buildClineSystemPrompt` (`stablePrompt`), `formatModePrompt`, `message-builder.ts`, `runtime-builder.ts`, `command-guard-extension.ts` |
| Your own system prompt (`settings/fix-cline-system-prompt.md`) | none | `buildClineSystemPrompt` (`customTemplate`), `readArborSystemPrompt` |
| The compacted chat goes on after editing a message or restoring a checkpoint | `keepCompacted` | `fitSessionCompactionState`, `sdk-keep-compacted.ts` |
| Forgiving edits (line numbers, spaces at line ends, indentation; closest lines when nothing matches) | none | `lenient-replace.ts`, both editors |
| Tool results as the model's plain text (2026-12-22, reviewed with Fable): the built-in tools' `{query, result, success}` records go to the model as text, not JSON (one record: its result; several: a `=== query ===` header before each; other shapes stay JSON), also in the oversized-result preview; file reads carry no per-line numbers (ranges are in the query and the "Showing lines a-b of N" footer); an exact edit replies with the changed line span, not a diff that repeats new_text (a lenient match still shows its diff); the editor asks for the smallest unique `old_text` and no longer offers `insert_line` (still accepted). Why: JSON escaped every newline, quote and backslash of a read (31% more characters than raw on `editor.ts`, numbers alone 22%), copies of escaped or numbered lines broke edits, and the escaping and numbers left no verbatim run for a local server's lookup drafts | none | `renderToolOperationText` in `ai-sdk-format.ts`, `prepareToolResultPreview` (`tool-result-cache.ts`), `file-read.ts`, `editor.ts` (`describeEdit`), `lenient-replace.ts`, `schemas.ts` (`EditFileToolSchema`), `definitions.ts` |
| Opening a file from the chat (the chat's folder first; images and PDFs in VS Code's viewer) | none | `open-file.ts`, `openFileRelativePath.ts` |
| Every file an answer names is a link: in `code`, in plain or bold text, a Markdown link to a file; full Windows paths, `\`, spaces, `file.ts:12` (opens at the line). Only files that exist; a network path is never looked up by itself | none | `FileLinks.tsx`, `chat-file.ts`, `ifFileExistsRelativePath.ts` |
| Live settings (globalState.json and models.json changed outside VS Code) | none | `live-settings.ts`, `ClineFileStorage.reloadIfChanged`, `StateManager.syncGlobalStateFromDisk` |
| Subagents and agent teams off unless turned on (2026-12-23: `start_session` does their work, and their tools cost context on every request) | `subagentsEnabled` (Features page), `"agentTeams": true` in the settings file | `cline-session-factory.ts`, `state-keys.ts`, `settings.ts` |

Not yet: Arbor's own settings page for these switches (the `.pyw` writes them for now). Subagents and
agent teams are off when the file says nothing, in the `.pyw` and Arbor alike.

## Arbor's own folder

Cline keeps everything in `~/.cline`. Arbor's folder is `~/.arbor` (data in `~/.arbor/data`). `CLINE_DIR`,
`CLINE_DATA_DIR` and Cline's other variables still choose another place. Arbor never sets them itself: a `cline` that
is run from Arbor would inherit them.

**Where it is decided.** `ARBOR_HOME_DIRECTORY_NAME` (`shared/src/storage/arbor-home.ts`), used by `resolveClineDir()`
in the SDK and CLI and by `resolveArborDir()` in the extension (`src/shared/storage/arbor-dir.ts`; Cline had the default
written out in ten places there).

**The first start** (`shared/src/db/first-run-copy.ts`). When `~/.cline` is there and Arbor's folder has neither
the marker (`data/arbor/copied-from-cline.json`) nor data of its own, its content is copied once, before anything reads
or writes the new folder: at the top of `activate()`, before the CLI loads (`cli/src/utils/first-run.ts`; not for
`--help` and `--version`), and in the Hub daemon. With `CLINE_DIR` or `CLINE_DATA_DIR` set, or the CLI's `--config` or
`--data-dir`, nothing is copied. Logs, caches and the like in `~/.arbor/data` don't count as data. If there is other
data and no marker, nothing is copied and the user is told once how to copy after all.

- *In VS Code* the copy runs in a process of its own (`dist/first-run.js`, `sdk/first-run-process.ts`), as
  SQLite would stop every extension while it copies a large database. The notification shows the size and has a Cancel,
  which removes what was copied. After a cancel or failure the user chooses: try again, or start empty.
- *All or nothing:* the copy is made in `~/.arbor.copying/new`, written through to the drive (databases, settings,
  keys) and renamed; the marker is written last. What a stopped copy left is deleted and made again. If `~/.arbor` is
  there already, its content stays: folders are joined one level down (a skill of each), and what both have is Arbor's,
  and reported.
- *Two at once:* SQLite's exclusive lock on `~/.arbor.copying/lock.db`; the system frees it when its holder dies. Start
  Empty needs the same lock. The lock file stays, also after a cancel, for as long as a copy is needed: a process that
  waits for a deleted lock and one with a new lock would both copy. What a process left that ended just before cleaning
  up is removed at the next start.
- *Cline's folder is only read.* An open database is read with `VACUUM INTO` over a read-only connection. A WAL
  database that no one has open is copied as files and opened in the copy, because even a reader leaves `-wal` and
  `-shm` beside it.
- *Links:* what is behind a link is copied, or Arbor would write into Cline's data through it (`~/.cline/data` on
  another drive, say). A link stays a link only under `skills/` and `plugins/`, and in the user's own files under
  `data/workspaces/chat/`. A link that goes round is left out and reported.
- *What can't be read* is left out and reported (in the message, by number, and in the marker, by name), as is a
  damaged database: unchanged, its schedules would run twice and its paths would lead into Cline's folder. When it is
  in `data/db` or `data/settings`, or is `globalState.json`, `secrets.json` or the vault, there is no copy: except that
  a damaged database never stops it, since trying again would not help.
- *A full drive:* the space is checked first, and a failure removes the unfinished copy and says why.
- *Saved paths* that begin with the old folder are changed, in JSON files and in the databases' path and `*_json`
  columns (`messages_path`, for one), in each spelling: `~/.cline` itself, where it really is when it is a link, and
  the same for a linked folder in `data`. A path that a database doesn't let us change (a UNIQUE column) stays, and is
  reported. Chat texts and the files in the folder for chats without a project are not touched. Should one be missed:
  deleting a chat only deletes files that are really inside Arbor's sessions folder (`SessionArtifacts.ownPath`).
- *Checkpoints* are git refs in the user's project, `refs/cline/checkpoints/<chat id>/…`, and a copied chat has the id
  it has in Cline. So deleting a chat that is older than the copy leaves its refs (`isFromCopy`); they stay in the
  project until Cline's chat is deleted.
- *The message* is told once, by the next window or command, whoever made the copy: a Hub, or a window that was closed
  meanwhile (`takeCopyMessage`; the marker's `toldAt`). It also says when a Hub answers on Cline's port, 25463.
  That is Cline's own or an earlier Arbor's, which has no idle exit, so it is never stopped from here.
- *Cline's variables for one file or database* (`CLINE_CRON_DB_PATH`, `CLINE_DB_DATA_DIR`, …) count for both programs:
  what they name is neither copied nor paused, and the message names the ones that are set. Pausing there would pause
  Cline's.
- *Not copied:* logs, caches, locks, the Hub's own files and queue, the search index of the chats (it is built again),
  the state of running chat connectors, and `worktrees`, `kanban` and `remote`, which stay where they are, as do the
  paths to them.
- *Sign-ins* with a refresh token that changes at each use work in both until one program refreshes it; then the other
  has to sign in again. There is no way to share or split one from outside, so the message and the README say it.

**Nothing runs twice.** Schedules (database, and `enabled: false` in each file in `cron/`, since the Hub reads the
files again), automatic tasks (mode `manual`; the marker keeps the old mode) and chat connectors are paused in the
copy; queued runs are cancelled. Cline's can't be paused instead, as its folder is not to be changed, and a schedule
that runs in the tool where it was made is no surprise. The message after the copy says how many were paused.

**Rules, workflows, hooks and skills.** Two kinds, by who owns the folder:

- *`Documents/Cline` (rules, workflows, hooks, MCP servers) and `~/.agents` stay shared.* They are the user's
  documents; Arbor reads them live, so a rule that is edited counts in both, as before. A second `Documents/Arbor`
  would start as a copy, and the two would drift apart without anyone noticing.
- *`~/.cline/skills`, `rules`, `workflows`, `hooks`, `agents` and `plugins` are copied once* and are Arbor's from then
  on. They sit in Cline's own folder, and both programs install, update and delete things there
  (`plugin install`). Everything keeps working after the change; something added in Cline later has to be added in Arbor
  too. For a skill that both should have, `~/.agents/skills` is the place.

**The Hub** has its own port (25473, development 25476; Cline's are 25463 and 25466), discovery file
(`locks/hub/arbor.json`), owner names and process marker (`--arbor-hub-daemon`, which `arbor doctor` looks for). Its
health answer and discovery record say `product: "arbor"`. A Hub that doesn't say so is never used, drained or stopped;
if it has the port, Arbor says what is in the way. If both are given one folder, two Hubs would run its schedules
twice, so Arbor's also holds the lock Cline's takes there (`cline-hub-lock.ts`): whichever is second doesn't
start.

**Not shared before either:** the vault's key (VS Code's secret storage, per extension; the copied vault opens with it),
connectors' secrets, the *Continue later* timers and the browser pane's profile (VS Code's storage for Arbor).

**Left as Cline's:** the folder on an SSH host (`remote-environments.ts`) that only Cline's desktop app uses.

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
- A subagent (`spawn_agent`) runs inside its parent's tool call, so the parent goes on when it ends. A teammate run
  that ends wakes its lead in core already (`shouldAutoContinueTeamRuns` in `local-runtime-host.ts`: the lead's
  turn stays *running* while runs are pending). Cline broke this by stopping the lead when another task was shown;
  background sessions (below) keep it alive, and a parked lead whose teammates run is never stopped as idle.
- `continue_later` (a tool, `sdk-session-tools.ts`): the model asks to be woken after some minutes or at a time,
  with a note; `cancel` drops its timers. `SdkContinueTimers` keeps them in
  `<global storage>/fork/continue-timers.json` (up to 7 days ahead, 10 a session; one missed while VS Code was
  closed fires 5 s after it starts). A timer that fires goes through `SdkContinueTriggers.wake` like a command's
  end: queued, a new turn, or the task resumed in the background.

## Background sessions: how they work

- Cline stops the live session when another task is shown or a new one started. Arbor *parks* it instead
  (`SdkBackgroundSessions`, `sdk-background-sessions.ts`; `parkActiveSession` in `SdkController.ts`): it goes on
  in the same session host, its events still arrive and update its status, tokens and team.
- What a parked session asks waits for the user: a tool approval the settings don't auto-approve, or a question.
  A notification says so, with *Open task*. An approval or question that was showing when the task was left goes
  with it (`SdkInteractionCoordinator.detachPending`) and is shown again when the task is opened.
- Opening a parked task takes it back (`take` in `SdkTaskControlCoordinator.showTaskWithId`): its rows are read
  from the live session, no resume button, and it goes on streaming.
- Edits by a parked session are written without opening a diff view (`quiet` in `sdk-diff-edit-coordinator.ts`).
- A parked session that has been idle for 60 s (`BACKGROUND_IDLE_STOP_MS`) is stopped; its history stays.
- A message to a task (from the user or another session, or a continue trigger) goes, in this order, to the
  displayed task, a parked one, or resumes the task in the background (`deliverToTask`, `resumeInBackground`).

## Session messaging and the session tree

- **A tab per session** (`hosts/vscode/chat-tabs.ts`, `sdk/sdk-session-controllers.ts`): each session has its
  own controller, and a tab is only a view of it. Closing the tab of a working session leaves it working; opening
  its row shows it again. Sessions without a tab stop a minute after their work is done. Tabs come back after a
  reload (`useKeepTaskId.ts`). The *main* controller has no page; it owns what all share: MCP servers, providers,
  sign-in, timers. A page's events go only to it (the optional `controller` of the `subscribeTo*` senders). Mode
  and auto-approve belong to a tab (`StateManager.forTab`); provider and model are shared. Edits that are approved
  by themselves open no file, and a diff that needs approval opens beside the chat, or behind the file the user is in (`chat-column.ts`).
- **The *Sessions* view** (`hosts/vscode/session-tree.ts`, built by `buildSessionTree` and
  `groupSessionTree` in `sdk-session-tree.ts`), the whole of the Arbor side bar: *Waiting for you*, *Working*,
  then by last use; under each task its subagents, teammates and team (nested by `parentSessionId`), commands
  left running and continue timers. Search, rename, delete, next / previous (`Ctrl+Alt+]` / `[`), send a message,
  stop, open a command's log, cancel a timer. It refreshes on session events and every 5 s, only while visible.
  The view is reloaded often, so its listings must never read conversations: always `hydrate: false` (a session
  without a saved title, model or cost is otherwise read whole, each time), and `includeSubagents: true` for the
  child sessions, which are left out without it. `CoalescedReload` (`sdk-coalesced-reload.ts`) runs one reload at
  a time and rests after a slow one. Its first version did none of this and froze the extension host on a store of
  some 500 sessions (440 conversations read per reload, reloads overlapping, then *too many open files*).
- **User to session**: *Send message* on a row. A message to a subagent or teammate goes to its root task with
  `[For your <kind> <label>, from the user]`: their sessions run inside the root's.
- **Agent to agent** (`sdk-session-tools.ts`): `list_sessions` (the tasks with their ids and status) and
  `send_to_session` (to another task; it names the sender and how to answer; up to 6 a minute, 8000 characters).
  An idle or stopped task starts a turn with it.
- Known limits: hook messages and the *too many mistakes* question of a parked session show in the displayed task
  (their requests carry no session id).

- **Reply to a selection** (`webview-ui/src/components/chat/SelectionReply.tsx`): select any text in the chat, press
  *Reply*, and it is quoted above the message box. It replaces Cline's quote button, which worked on two kinds of
  row.

## Settings in their own tab

- The Settings button, and every link in a chat that opens Settings, shows one *Arbor Settings* editor tab, at the section
  asked for (`openSettings` in `chat-tabs.ts`, `openSettingsTab` in the page's `ExtensionStateContext.tsx`,
  `SettingsTabView.tsx`). Done closes it; it comes back after a reload. History, MCP and the account still open in the chat.
- OpenAI Compatible: a button beside *Model ID* loads the server's model list again and says how many came back; the list
  is asked for with `Cache-Control: no-cache` (`OpenAICompatible.tsx`, `refreshOpenAiModels.ts`).

## The working folder

- A new session shows its folder above the message box (`WorkingFolderButton.tsx`); a click offers the window's folders,
  the folders of recent sessions that are still there, and *Browse…* (`hosts/vscode/choose-folder.ts`,
  `sdk/working-folder.ts`). A folder not yet trusted is asked about first, as the window's own is.
- The controller keeps it (`workingFolder` in `SdkController.ts`) and gives it wherever Cline asked for the window's
  first folder (`getWorkspaceRoot`): the session, its tools and commands, rules and skills, mode and model changes,
  "@" search (searched first, or alone when the window hasn't got it), and opening files from the chat.
- A session opened again works on in the folder it ran in, if that is still there; Cline used the window's folder for
  anything that restarted the session (a mode or model change). Starting a new task in the tab goes back to the
  window's folder.
- Hooks: a session runs the hooks of its working folder's `.clinerules/hooks` as well as the window's and the global
  ones (HookFactory's `sessionWorkspaceRoot`, which is the session's folder). The chat's hooks list, and its create,
  toggle and delete, show that folder beside the window's (`core/hooks/hook-folders.ts`).

## Sub tasks

- Right-click a task in the Sessions view: *New Sub Task* opens a new tab in that task's folder, marked "Sub task of ..."
  above the message box. Its first message ends with a line that names the parent session and asks it to send its
  result there with `send_to_session`. The parent line goes last so the session's name still comes from the message.
- The sub task is listed under its parent, and so on down (`sdk/subtasks.ts`; the links are kept in
  `<Cline data>/arbor/subtasks.json`).

## Projects

- A project has a name and a working folder (`sdk/projects.ts`, kept in `<Cline data>/arbor/projects.json`). The
  Sessions view lists the projects first, each with its sessions under it (what waits or works first) and their sub
  tasks under those; the other sessions keep their dated groups.
- *New Project* (the view's title bar) asks for the folder and a name. A project's **+** starts a session in its folder;
  its menu renames it, changes its folder (for new sessions; started ones keep theirs) or removes it (its sessions stay,
  outside any project). A session's menu has *Move to Project...*. A sub task of a project's session is in the project.

## Each session's provider and model

- A chat's tab has its own provider and model: the settings named for Plan or Act mode (`actModeApiProvider`,
  `actModeOpenRouterModelId` and so on). `StateManager.forTab` keeps them for the tab; every request from the tab's page
  runs with the tab's settings as `StateManager.get()` (`StateManager.runIn`, an AsyncLocalStorage), so Cline's own
  code reads and changes the tab's. A session's config is built from its tab's settings, also when it is rebuilt.
- The model button in a chat opens *Model for this session* in that tab. A change there is the session's only, so
  picking Claude for one task never makes every new session use it. The Settings tab sets the provider and model new
  sessions start with, and the keys and addresses every session shares (so two sessions can't use two different
  OpenAI Compatible addresses; an Omni Server beside it has an address of its own).
- A session's choice is kept by its id in `<Cline data>/arbor/session-models.json` and given back when it is opened
  again, after a reload too (`sdk/session-models.ts`).
- Its icon: the tab and its row in the Sessions view show the provider (`assets/icons/providers/*.svg`, made by
  `arbor/make-provider-icons.py`): Claude, OpenRouter, local (LM Studio, Ollama, or an OpenAI Compatible or LiteLLM
  server on this computer or the local network), OpenAI, Gemini, Cline, an Omni Server, and a cloud for any other.

## Omni Server

- A provider of its own (`omni`) for a server that does chat and media behind one OpenAI-style address. It speaks what
  OpenAI Compatible speaks (`family: "openai-compatible"` in `llms/src/providers/builtins.ts`); what it adds is an address and an
  optional key apart from OpenAI Compatible's (`providers.json`), and one page for all of it (`OmniProvider.tsx`).
  No address set means `http://localhost:8080/v1`; an address without a path gets `/v1`, for the
  list, the chat and the media alike (`connectionBaseUrl`), and one with a path stays as it is. It leads the provider list
  (`popular: 1`); Cline's own entries come after the other popular ones.
- Its chat models come from `GET /v1/models` (`core/src/services/providers/omni-models.ts`), by their ids as
  listed. Left out: entries with a `media.endpoint`, or whose `architecture.output_modalities` has no `text`. The same list
  gives the context size, output limit and input kinds when it has them; a session reads it when its config is built
  (`sdk/omni-server.ts`, 3 s at most), and what the user typed on the page wins. A server that is off, asks for a
  key or refuses it is said on the page.
- The media tools use its address and key as they do OpenAI Compatible's. `arbor.media.*` is one set for all
  providers, so a model set there for one server may not be on another: the page says when an Omni Server's list doesn't
  have it. It is sent as it is all the same, and the server's error says so; no other model takes its place.
- Not there yet: what the server loads, what waits and for how long.
- Tests: `omni-models.test.ts` (the list), `omni-provider.test.ts` (chat and tools), `omni-server.test.ts`
  (two providers side by side, a reload, media), `OmniProvider.test.tsx` (the page); all on made-up servers.

## Sub agents at work

- A session's row has a badge with the number of its subagents and teammates that work now, at any depth (a file
  decoration on the row). Its name takes the colour of its state: blue works, yellow waits for the user, red failed.
- A subagent listed from its saved file alone (Cline's manifest fallback says `isSubagent: false`) is known by its
  origin (`sessionHistoryOrigin.mode`), so it is not shown as a session of its own (`sdk-task-history.ts`).
- A session reopened after VS Code restarts runs in a new process, but its row kept the old process's id, and the
  subagents it starts copy that id. Cline's stale-session check then marked them failed within seconds of starting
  (the session too, mid-turn), though they worked on. Now a session's row (and manifest) takes the id of the process
  that runs it at its first turn there (`recordSessionPid`, `session-pid.test.ts`).

## Releases

- A release is tagged `arbor-vX.Y.Z-N` (Cline's version, then ours), so its tags never mix with Cline's `vX.Y.Z`.
  It carries the `.vsix` from `bash arbor/build.sh`; install it with `code --install-extension <file>`.

## Photos, videos and sound

- `read_media` (a tool, `sdk/media-tool.ts`): a photo is shown to the session's model; a video becomes pictures at
  even times, shown to it too; sound becomes text by a *media model*, any server with an OpenAI-style API
  (settings `arbor.media.*`), which also describes pictures to models that can't see. ffmpeg does the cutting.
- **Pictures in a long chat**: Cline adds them up from the oldest and sends placeholders once 8 MiB is reached, so
  each new picture is lost. Here the newest always go (`selectMediaToLeaveOut` in `shared/src/llms/media.ts`), up to
  50 MB, or what the model's server says it takes. The oldest make room in large steps, so the start of the chat seldom
  changes and a server that keeps it needn't read it again.
- **The server's own limits**: a server with an OpenAI-style API may give `media_limits` in its model list
  (`GET /v1/models`; the fields are in `shared/src/llms/media-limits.ts`). They are read when a turn starts
  (`core/src/services/llms/media-limits.ts`) and belong to the model loaded then. The smaller of `max_request_bytes`
  and `gateway_max_request_bytes` counts, less 14 MB for the text. Whatever is missing keeps our default: with only a
  gateway's size, the 50 MB stay, unless the gateway takes less. They replace the fixed numbers for a picture's size, a
  request's total and the picture formats, in `read_files` too.
- **A video itself**, for a model whose server lists `video`: `read_media` sends a small copy (`sdk/video-copy.ts`)
  with the pictures a second the server looks at, of a size the model's context has room for (a quarter of it, 32,000
  tokens at most), and 20 MB at most. Asked for `pictures`, or if the copy fails, it gives pictures as before. Sound goes
  to the media model; without one, to a model whose server lists `audio`.

## Making pictures, speech and videos

- Six tools (`sdk/media-generate-tools.ts`): `list_media_models`, and five on the media endpoints of a server with an OpenAI-style API
  (`sdk/media-api.ts`, OpenAI's own shapes): `generate_image` (`POST /images/generations`), `edit_image`
  (`POST /images/edits`, multipart `image` or `image[]`, `mask`), `generate_speech` (`POST /audio/speech`),
  `transcribe_audio` (`POST /audio/transcriptions`, or `/audio/translations` with `translate`) and `generate_video`
  (`POST /videos`, then `GET /videos/{id}` every 5 s up to 30 minutes, then `GET /videos/{id}/content`). Pictures come
  back as `b64_json` or a `url`.
- The server: the session's own when its provider is OpenAI Compatible or Omni Server (its base URL, key and headers, given to
  `arborTools` by `vscode-session-host.ts`), otherwise `arbor.media.baseUrl` with its key variable. Each tool is
  offered when its model is set, or when the server's model list has models that do it (`media.endpoint`;
  off with `arbor.media.autoModels`): `arbor.media.imageModel`, `imageEditModel` (empty: the picture model),
  `speechModel` (and `speechVoice`), `transcriptionModel`, `videoModel`. A change reaches open
  sessions once they are idle (`mediaModelsChanged`).
- The settings page has a *Media models* section under OpenAI Compatible and Omni Server (`MediaModels.tsx`), with the server's
  model list to pick from; it reads and writes those VS Code settings (`getMediaModels`, `setMediaModel`).
- Through a gateway that puts a prefix before the models' names it works the same: the listed name is sent as it is.
  `media-gateway.test.ts` tries it, with a command that starts the gateway in `ARBOR_TEST_GATEWAY` (else skipped).
- The agent chooses the model, as it does any tool's option: `list_media_models` gives each model's `media` object as
  the server says it, read again on each call (what it can do, whether it is loaded, its seconds to load and run), and
  every media tool takes a `model`. Without one the model the user set does the job; with none set, none is sent and the
  server answers with the models that can. Arbor never takes one from the list itself, and tries no other. What the
  agent asks goes to the server as it is, and its error comes back unchanged.
  The result names the model that ran (`X-Media-Model`).
- A made file goes into `arbor.media.outputFolder` (`media`) in the session's folder, named after the prompt and the
  time, or where the model says (inside the session's folder only); never over a file that is there. The result names
  it on a line `Saved: <path> (<type>, <size>)`.
- They ask like edits (the *Edit files* auto-approval); `transcribe_audio` like reads.
- The chat: a media tool's row is a `media` tool row (`sdk/media-display.ts`) with what was asked and the files,
  read from the tool's result, so a reopened chat shows them too. The page reads each file through `readMediaFile`
  (pictures, sound and video only, 64 MB at most; larger ones are a link) and shows a picture, a sound player or a
  video player, with a link that opens the file (`MediaRow.tsx`). The page's content policy now takes `blob:`
  pictures and `media-src blob:`; without it no picture or player made from bytes could show.
- Sound or video files a user attaches (now offered by the file picker) reach the model as a line naming the file's
  full path, so it can use `read_media` or `transcribe_audio`; it was "Cannot read binary file"
  (`core/.../local/user-files.ts`).
- What reaches a chat server: a picture as `image_url`, sound as `input_audio` (mp3), a video as `video_url`; tested
  against a made-up server (`media-limits.test.ts`). `@ai-sdk/openai-compatible` takes only wav and mp3 sound,
  so `read_media` always sends mp3.
- Tests use a made-up media server (`media-fake-server.test-util.ts`), which the try-out uses too.

## The browser pane

- `sdk/browser.ts`: one Chrome or Edge page (`ensureBrowser`: the installed one, else a Chrome
  downloaded once, which `@url` mentions use too), driven by puppeteer-core, with its own profile in Arbor's storage (`arbor-browser`). It keeps the
  console (500), every request (500; headers, post data and the body on demand) and what the model was already told,
  so each answer ends with only the new problems (console errors and warnings, uncaught errors, failed requests,
  statuses of 400 and up; not `favicon.ico`).
- Five tools (`sdk/browser-tools.ts`): `browser_open`, `browser_act`, `browser_read`, `browser_run`,
  `browser_storage`. A target is an item's number from the last reading, a CSS selector, or the visible text, label
  or placeholder. They follow the *Use the browser* switch (`isBrowserTool` in `sdk-tool-policies.ts`).
- The pane (`hosts/vscode/browser-panel.ts`, *Arbor: Open Browser*, opened by the first tool call): a live
  screencast of the page with an address bar; the user's mouse, wheel and keys go to the page. The page's viewport
  follows the pane's size.
- The browser's requests go into the session memory (`recordBrowserRequests`, kind `network`); a network search
  keeps the session's own requests, since `browser_open` clears the live log.
- Chat rows: `browser` and `memory` (`sdk/tool-display.ts`, `ToolRow.tsx`); a cookie's value never
  shows.
- Cline's old `browser_action` code (no longer offered in 4.x) is gone; `UrlContentFetcher` and the browser settings stay.
- Tests: `browser.test.ts` on a made-up shop (skipped without a browser installed); the VS Code try-out
  (`.tools/browser-tryout.mjs`, not in the repo) covers the pane, the rows, the memory's traffic and the connectors.

## Session memory

`sdk/memory*.ts`: every turn of every session in `arbor/memory.db` (Node's own SQLite, an FTS5 trigram index),
filled from the saved sessions in the background and as each turn ends. Tools `memory_search` and `memory_read`,
approved like reads. Settings `arbor.memory.*`. See the README.

To look at it: `arbor.memory.open` (the bookshelf button above the Sessions list and on a chat tab) and the *Session
Memory* part of the Features page (`SessionMemory.tsx`, over `getSessionMemory` and `openSessionMemory` in
`ui.proto`) open one tab, with the search box in focus. `hosts/vscode/memory-panel.ts` is the page,
`sdk/memory-page.ts` what it may ask for, `hosts/vscode/memory-host.ts` joins them to VS Code. Every answer
opens the file read-only (`MemoryStore.openToRead`, over `loadSqliteDb`'s `readOnly` in `sdk/packages/shared`) and
closes it again: no schema is made, upgraded or repaired, and writers never wait for it. Lists come in pages of 40 or
60 from a cursor; entries show 1,200 characters until asked for whole. Measured on a made-up memory of 3,000 sessions,
108,300 entries and 193 MB: the session list 25 ms, a search 4 to 350 ms (a word that most entries hold is slowest).
Tests: `memory-page.test.ts`, `SessionMemory.test.tsx`, `sqlite-db.arbor.test.ts`.

## Connectors

`sdk/connectors*.ts`, `hosts/vscode/connectors-host.ts`, `connectors/` (the runner, `BUILD.md` and the
bundled *quick-checks*), the `arbor-connectors` skill. Seven `connectors_*` tools; each call in its own child process
with a time limit; secrets in VS Code's secret storage; a destructive action always asks; `connectors_act` is refused
in Plan mode. Settings `arbor.connectors.*`. See the README.

How to make and use one comes with the tools, as a rule kept in a rules file or a memory can be missed (the owner,
2026-12-23):

- `BUILD.md` is the spec, S1 to S8. `specGaps` checks it: `connectors_test` says "met" or what is missing, and
  `connectors_status` and `connectors_guide` list the gaps. A connector with gaps still runs.
- Every action has a `guide`: when, returns, watch, example. A session's first change through a connector gives back its
  guide and doesn't run, unless it was read; the first look through one with rules or a `watch` brings them; an error
  brings the action's guide.
- `rules` in `connector.json` hold for one connector. `RULES.md` in the connectors folder holds for all: it stands in
  `connectors_find`'s description, so every session has it (the first 2,000 characters).

- **Guards** protect the user (the owner, 2026-12-23): `guard` on an action blocks it (a reason alone), holds it until
  other actions ran in the session (`after`, with the `same` arguments, within `minutes`), or has a function that checks
  what must be true (`check`; only `true` passes). Arbor holds them (`connectors-guards.ts`, the check in `runner.mjs`);
  a wrong guard keeps the action from running. S8 wants one on every destructive action, and the tool texts ask the model
  to put dangerous steps in a connector. As the model writes these files, Arbor keeps the strictest protection seen in
  `connectors-guards.json` in its storage; less than that asks the user once.
  Known limits: a command that does the same thing goes by the rules for commands; an action copied under a new name
  starts without a record; a check or a step whose code was changed isn't noticed. The owner (2026-12-23): "this is
  acceptable, if ai wants to do some harms it will not use it through the connector anyway". Guards are against mistakes.

## How the model works

`WORK_RULES` (`shared/src/prompt/cline.ts`), in every mode and also in a system prompt of the user's own: no throwaway
scripts, a tidy folder tree with nothing stray at the root, no guessing, always test and verify, clean up what isn't part
of the result. The user's and the project's rules come after it.

## The vault

`sdk/vault.ts`, `sdk/vault-tools.ts`, `hosts/vscode/vault-host.ts`. `arbor/vault.db` in Arbor's data folder
(Node's own SQLite): table `secrets` (name, kind, label, and the value sealed with AES-256-GCM: iv, tag, data; the
name is the associated data, so a value moved to another name won't open) and `access_log` (read, add, change,
remove, missing; who, session, reason; the newest 20,000). The key is 32 random bytes in VS Code's secret storage
(`arbor.vault.key`); a check row tells a wrong or lost key, and then nothing is changed. Tools: `vault_list` (names
only) and `vault_ask` (a password box), approved like reads. Connector secrets (`ConnectorSecrets`, with the action
and session via `secretsFor`) live there: `connectors/<connector>/<name>` for a plain name, the name itself for one
with a slash; ones in VS Code's secret storage from before are moved in when first used. Commands: `arbor.vault.add`,
`arbor.vault.manage`, `arbor.vault.log`. `arbor.vault.manage` (the key button) opens the vault's tab:
`hosts/vscode/vault-panel.ts` is the page, `sdk/vault-page.ts` what it may ask for. The page gets a value
only when the user presses Show (logged, hidden again after 30 seconds or when the tab is hidden).

## A session starts another

`sdk/session-start.ts`: `start_session` (message, title, provider, model, folder, show) and `list_models`. The
controller (`startSessionFor`) finds the caller's folder and project; `ChatTabs.startSession` opens a tab without
taking focus, makes it a sub task of the caller (`subtaskHeader`: report back with `send_to_session`), sets the
model with `setModelSelection` (the provider and its model key, Plan and Act) and calls `initTask`. The model's info
comes from the catalog at run time. Providers set up: `providers.json` entries with a key, a sign-in or an address,
or a local one. Five starts per session in ten minutes. Chat rows: `session`.

## The example

`apps/vscode/example` (a made-up shop with two bugs), `hosts/vscode/example.ts`, the walkthrough
`ArborExample` (`walkthrough/arbor-*.md`), opened once on a fresh install (`arbor.example.showOnInstall`).
*Run the Example* copies the example into Arbor's storage (an earlier copy is kept aside in `example-earlier`),
makes the project *Arbor example*, and starts a session there whose message has it use the browser pane,
`start_session` with `send_to_session` back, and a connector.

Opening or running it also adds two recorded tasks to the project (`example/tasks/recorded.json`,
`sdk/example-tasks.ts`): the shop fixed, and its reviewer sub task that messages back, to open before any model
runs. They are written in the saved-task format History reads for tasks from before the SDK (`state/taskHistory.json`,
`tasks/<id>/`), in Arbor's own storage in VS Code. They are added once: a deleted
pair comes back the next time the example opens (`fork/example-tasks.json` notes their ids).

## What a fresh install comes with, and what it doesn't

- **Exa's web search** as an MCP server (`sdk/default-mcp.ts`, called from `extension.ts`): Exa's hosted
  server `https://mcp.exa.ai/mcp` works without a key at a free rate limit (a key in an `x-api-key` header raises it).
  Its `web_search_exa` and `web_fetch_exa` read the web and change nothing, so both are approved. It is added once
  to the MCP settings: not when a server of that name or at that address is there, and not again after the user
  removes it (`fork/default-mcp.json` in Arbor's storage notes it). At activation Cline's MCP hub may have the
  settings file open, and Windows then refuses to replace it for a moment: the write is tried again.
- **Arbor's own walkthrough only.** Cline's (`ClineWalkthrough`) is gone; the *Open Walkthrough* command and the home screen's button open *Try Arbor's example*.
- **"You are Arbor"** opens the built-in system prompts (`prompt/system/act.ts`, `yolo.ts`, the fallback in
  `cline-session-factory.ts`). A prompt of the user's own (`fix-cline-system-prompt.md`) replaces them and keeps its
  own wording.
- **Subagents and agent teams off** (see *Fixes built in*).
- **A readme in the `.vsix`**: the repository's README, with links and pictures that point at GitHub
  (`arbor/vsix-readme.mjs`; an SVG becomes its PNG, as VS Code shows no SVGs there).
- **No JetBrains host** (2026-12-23): Cline's JetBrains plugin ran the extension in a Node process of its own
  ("standalone", "cline-core"), over gRPC. Arbor has no such plugin, so that host is removed: `src/standalone`,
  `src/hosts/external`, the SQLite lock, the testing platform and its recorder of gRPC calls, their scripts and npm
  packages, and the branches for it in `src` and the webview. The host bridge (`HostProvider`, `proto/host`) stays, as
  the VS Code host is built on it; it has only the calls VS Code answers.
- **Unused parts of Cline's repository removed** (2026-12-23: lean code, and no more Cline releases are expected):
  `docs/`, `assets/`, `evals/`, the example apps and SDK examples, `apps/vscode-rollout`, Storybook, the Marketplace
  publishing files, the Windows signing action, the release workflows and scripts, `@cline/ui`, and Cline's working papers:
  agent rules and skills (`.agents`, `.clinerules`, `.cline`, `.claude`, `.codex`), change logs and guides. Its used parts
  moved: `GeneratedMediaContent` into `apps/vscode/webview-ui/src/components/chat/` (a copy in
  `apps/cline-hub/src/webview/src/components/`), the Markdown and Mermaid files into `apps/cline-hub/src/webview/src/lib/markdown/`.

- **No link installs hooks, and no chat is uploaded** (2026-12-23). Cline had a link for one of its company customers
  (`vscode://…/lg-task`) that wrote hooks sending each tool call to an address in the link; a sync of chats to a company's
  cloud storage, switched on by environment variables; and a file (`endpoints.json`) that moved it to other servers of Cline's
  and kept it from starting when it was wrong. All three are removed. The other link, `/task?prompt=…`, starts a task with the
  text in it, after VS Code has asked whether Arbor may open it.
- **Nothing that needs Cline's own service.** The account, ClinePass, cloud sessions, the Marketplace and the
  organizations' remote config are gone (2026-12-23; first archived, then removed on the owner's word). The provider `cline` works with an API key, like any other. Settings of an earlier version are not
  changed: a saved `cline-pass`, or a sign-in to Cline, is kept but not used, and the provider page or the task says
  what to do instead (`sdk/cline-pass-gate.ts`, `shared/utils/cline.ts`, the webview's `utils/retiredProvider.ts`).
- **The first page is the provider set-up** (`ProviderSetupView`). An open task is shown before it (`App.tsx`), so the
  example's recorded tasks can be read before a model is set up.
- **No links to Cline's docs, wiki or Discord**; the text says what the link did. The About page keeps "Based on Cline".
- **No usage tracking**: Cline's (PostHog, OpenTelemetry, feature flags from a server) is removed with its packages, calls and
  setting (2026-12-23). Nothing about the user is counted or sent.
- **"Delete all"** stops each task before its record goes, and closes a tab that only shows one (`deleteTasks` in
  `SdkController.ts`).

## Checkpoints

`core/src/hooks/checkpoint-healing.ts`. In Cline, one file git can't take in (open in another program, gone
again, a nested repository without a commit) fails the snapshot of all files, with a line in the log only, and HEAD is
recorded instead: a restore then throws away edits that weren't committed, and new files. Now:

- Such files, and new files over 100 MB, are left out; the rest is snapshotted, and a restore leaves them alone.
- The chat says what is left out, or that there is no checkpoint and why. A turn without one is recorded as failed, so a
  restore never takes an older state for it.
- Thousands of line-ending warnings, or no git name and e-mail, no longer fail it.
- A session in a subfolder: a restore no longer deletes new files elsewhere in the repository.

**Undoing a restore.** After a restore of the chat or the files a message offers *Undo*, once; later it is the command
*Arbor: Undo Last Restore* (this window's last one). The files as they were are the git ref `refs/cline/restore-undo` of
the project, the newest only. It refuses while the session works, after a commit, or after another restore of the same
folder. What was changed since the restore takes the ref's place, so it isn't lost either. The chat before the restore
is its own task and is opened again (`src/sdk/restore-undo.ts`, core's `session/checkpoint-restore.ts`).

## What asks, and what plan mode refuses

- **Auto or Bypass** is each task's own (`sdk/task-asking.ts`; the button and the warning in `TaskAsking.tsx`). Auto asks
  by the switches, Bypass runs everything but what the next two lines say. In memory only: a new task begins in Auto, and
  so does every task after a restart; a sub task a task starts takes its parent's choice. The owner (2026-12-23): it
  "cannot be changed by the agent", so only the page's request `setTaskAsking` sets it: no tool, command, setting or link.
- **What can't be taken back always asks**, in both ("bypass is to remove the fiction but it still should provides some
  protection from non recovarable mistakes"): deletes, `git reset --hard` and the like, writing or copying over a file
  that is there, a database emptied, a package or release published (core's `command-loss.ts`, `command-words.ts`), a patch that deletes a file or moves one onto another.
  A connector's destructive action and a loosened guard ask too, and a password is always typed by the user.
- **`delete_files`** (`sdk/delete-files.ts`) only moves to the recycle bin, so it goes with the edits in Auto and runs in
  Bypass. The owner (2026-12-23): "delete is acceptable in bypass if it send them to recyclebi with a guard that checks
  if recycle bin can take them". The guard, before anything is touched: a drive with a bin that is on (`NukeOnDelete`,
  `NoRecycleFiles`) and room in it (`MaxCapacity` less what the bin's `$I` records add up to). VS Code then recycles or
  fails, never deletes for good (Electron's `trashItem`). What the bin can't take asks, for that call alone.
- **Arbor's own settings:** an edit or a command that names `~/.arbor/data`, the guards' record or VS Code's user
  settings always asks. A program that finds them another way isn't noticed.
- **Plan mode** refuses every tool that isn't known to only read. An MCP tool goes by its server's `readOnlyHint`.
  A command runs only when all of it is known to only read (core's `command-reads.ts`), read as its own shell does; the
  answer names what isn't known. Builds, tests and lint checks run; the project's own scripts and programs don't.
  What stands in quotes is looked through too (`bash -c`, `python -c`). A session started from a plan plans too.
- **MCP tools** go by their server's hints (the owner, 2026-12-23: "non read only tools, yes, and the user should be able to
  accept or do not ask again"): `readOnlyHint` runs, `destructiveHint` asks also in Bypass, all others ask in Auto. *Don't
  ask again* is a tick per tool, in the question's row and on the MCP page. *Use MCP servers* lets all but the destructive
  ones run, with a warning (`McpNotice.tsx`); it is off by default, and `mcp-asks.ts` turned it off once where it was on.
- Known limit: the tools of sub agents don't ask; plan mode does hold for them.
- Known limit: a connector's code has all of Node. Listing connectors loads `actions.mjs`, so its top-level code runs without
  a command's question, in plan mode too; and an action is only a reader because its author says `kind: "read"`. The Rust
  Arbor runs actions in a sealed page instead. Left so for now: guards and kinds are against mistakes (the owner: an AI that
  "wants to do some harms ... will not use it through the connector anyway").

### The history in one commit (after the clean-up is built and tested)

- First a full copy of the history on the owner's PC, checked by cloning from it. The local `upstream` refs stay.
- The releases, their files and their addresses stay: pages link to them. A tag is never deleted, as its release would turn
  into a draft. It moves to a commit without parents that has exactly the files of that version, so the source of each
  release still fits its files.
- `LICENSE` keeps Cline's license, its copyright line and the note that files were changed. It must not send the reader to
  `git diff v4.1.30`, which the new history can't answer; Cline's own repository has that version.
- The force push, and removing the old `main` (Cline's), are the owner's word.

### Few packages (2026-12-23)

The owner wants few packages and our own code where it is small. Replaced in the extension: `exceljs` and `mammoth` by
`integrations/misc/office-text.ts` (reads the zip and its XML), `image-size`, `open-graph-scraper` and `cheerio`
(`link-preview.ts`; `@url` mentions clean the page in the browser), `axios` (`requestJson` in `shared/net.ts`), `execa`
(`utils/run-file.ts`), `node-machine-id` (same id as before), `serialize-error`, `fast-deep-equal`, `js-yaml` (`yaml` does it),
`reconnecting-eventsource` (did nothing: the MCP SDK brings its own), `puppeteer-chromium-resolver`; in the page the
`rehype`/`remark` chain that copied text as Markdown (`turndown`, which was there already). In the command line program
`pino`. In the Hub page `shadcn` (its few styles are in `shadcn.css`), `motion` and ESLint (Biome does it). Both pages build
without the React plugin of Vite, which makes JSX by itself (a changed component reloads the page while developing).
For building: `vsce` (`arbor/pack-vsix.mjs`, which packs only what it names), `buf`, `ts-morph`, the `@grpc` packages
(`scripts/proto-utils.mjs` reads the .proto files), `husky` and `lint-staged` (Git's own `core.hooksPath`). Two terminal
test suites of Cline's that never ran here (`tui-test`, `tuistory`) are gone.

The programs of Codex and Claude Code (700 MB) are replaced by an empty package (`arbor/nothing`, `overrides` in the root
`package.json`): they never were in the `.vsix`, and both providers use the one the user has installed. In all, 1,829 packages (3.2 GB on disk) became
about 1,260 (0.9 GB).

### The rewrite

Since 2026-12-23 Arbor is written anew without anything of Cline's: [`REWRITE.md`](REWRITE.md). It takes the place of the steps below.

### Before it: the screens without React (the owner's wish, 2026-12-23)

The owner wants no dependencies: what Arbor uses is written here. Counted by `.tools/react-use.cjs` (not in the repo): the chat
page is 250 files (33,000 lines of .tsx), the Hub page 60 (16,000), the command line program's screens 233 files (13,000). They
use about 25 functions of React, and only 3 class components. So the components stay as they are, and what is under them goes:

1. **Our own small runtime** (done for the chat page, 2026-12-23): `sdk/packages/view`, about 2,600 lines: elements, hooks,
   context, memo, refs, portals, error boundaries, events, fields. It has React's names for as long as a package still asks for
   React (`vite.config.ts` of the page points them there; the types are still React's). All of the page's tests pass on it, and
   `src/view.test.tsx` passes on both (`ARBOR_VIEW=react` runs a test or a build on React, to compare). A streaming reply takes
   a third less work than on React, typing the same, and the page is 146 KB smaller.
2. **The chat page's packages on top of React**, one at a time, each with tests: the VS Code toolkit (button, link, text field,
   checkbox, dropdown, radio, panels, ring), `styled-components` (23 files, to plain CSS), the eight Radix ones (`components/ui`),
   `react-virtuoso` (the chat's list: the delicate one, see "A long chat"), `react-markdown` and its chain, the icons
   (72 of `lucide-react`), `fuse.js`, `fzf`, `clsx`, `class-variance-authority`, `tailwind-merge`.
3. **The Hub page's**: `@base-ui/react` (16 files), `cmdk`, `sonner`, `streamdown`, `use-stick-to-bottom`, `shiki`.
4. **The command line program's**: `@opentui/react` and the dialogs (its screen is drawn by `@opentui/core`, a native program).

After each step: the page's tests, and `node arbor/page-check/page-check.mjs <build> <build before>`: 31 screens and the speed of a
long chat in a hidden browser, compared point by point (build with `bunx vite build --outDir <folder>` in `webview-ui`). The field
for the message grows by itself now (`field-sizing`), so `react-textarea-autosize` is gone.

### The Rust Arbor's reading lists (to take over)

Its session sent word of them on 2026-12-23: a new group and marks in the lists, git's settings against programs in a project, and
two faults to look for here too. One is here: `$(` or `pwsh -Command` 20,000 times over keeps the guard busy for minutes (2,000
times for seconds): look at a word's name before reading on from it, and put an end to the length.
The other: a file git ignores that appears between the question and the run is deleted without a copy; look again right before.

### To look at after the clean-up

Findings of a review of the designs the Rust Arbor also took from Cline; each to be checked here before it is changed: how
much a compaction keeps word for word (20,000 tokens at most), `apply_patch` offered to models it doesn't suit, search hits as
`path:line: text`, the 6,000 character cap of `editor`, `fetch_web_content` asking for a prompt nobody answers, several commands
of one call run at the same time (`install` and `test` race). And the built-in system prompt, which is still Cline's text with
additions.

### Settled, not built yet

The owner (2026-12-23): "the goal is to remove the friction, the models now are smart and the user of this app should be a
power user. too much question and the user will disable all security". So Bypass asks only about what has no copy and what
leaves this PC; a net under a step is better than a question before it. The same rules in the Rust Arbor.

| | Auto | Bypass |
|---|---|---|
| Edit, any patch, `delete_files` | asks; "again": all of these, until the session ends | runs |
| A command | asks; "again": its program and verb (`npm test`), each part of a joined line, in this project, kept; not for code in quotes | runs |
| A command that deletes, writes over or discards what a checkpoint holds | asks as a command | a checkpoint first, then it runs |
| The same in a folder git ignores, by a known name (`target`, `dist`, `build`, `out`, `node_modules`, `__pycache__`, `.next`, `coverage`) | asks as a command | runs |
| `branch -D`, `tag -d`, `stash drop`, `--force-with-lease` to a branch that isn't the default one | asks as a command | runs; the result names the commit |
| A loss with no copy: other ignored files, outside the folder, names only the shell knows, no checkpoint possible | asks each time | a plain delete is told to use `delete_files`; the rest asks |
| A push to a public or unknown repository, a deploy, an upload | asks once for each place in a task | the same |
| A release or package published, a merge, a bare `--force`, a remote branch, a database, a disk or something in a cloud deleted | asks each time | asks each time |
| An MCP tool that isn't `readOnlyHint` | asks; "again": this tool, kept | runs, unless `destructiveHint` is true, or nothing is said and its name has delete, drop, purge, publish, merge |

- The list of kept answers stands in the settings, with a way to take each back. It replaces the one switch for all commands.
- `command-loss.ts` asks too often today: a bare `prune` (`npm prune`), `branch -d`, every `restore`, `clean -n`.
- No seal on the stored settings here: the question before a command touches them is enough.
- **Plan mode's command reader is turned round** (`command-reads.ts`; a review by Fable of the Rust Arbor's, tried on ours
  2026-12-23: 49 of 53 lines that change something pass as only reading, by an option it doesn't know). What passes is a small
  plain form: programs from a list, joined by `|`, `;`, `&&`, `||`, each with only the options listed for it by their whole
  names, every word literal text (no variable, no code in quotes, no wrapper, no program by a path). All else is refused with one
  sentence that names what to use instead. The 53 lines become tests, and the harmless ones that are refused today
  (`rustc -V`, `tsc -v`, `go build ./...`) have to pass. One reader for plan mode, for Auto and for what may be lost.
  The list of programs and options, and the lines, come as data shared with the Rust Arbor: a change is made in both.
  Its first version is there (`tools/reading`, 2026-12-23; take it from its `main`, not from an older commit): the rules, 160 programs, 1207 lines with their answers.
- **A connector's secrets** (`vault-host.ts`, `connectors-runner.ts`; found by the Rust Arbor's review, 2026-12-23). Today a
  connector that names `connectors/<another>/<name>` gets that one's secret and can write over it, and a plain name falls back
  to any secret of the vault with that name. To do: refuse names of other connectors and of Arbor's own secrets, let `set` write
  only under the connector's own name, drop the fallback or put it in `BUILD.md`, and cut a handed out secret from results also
  in base64 and percent-encoded. A shared name (`weather/api_key`) stays readable, as `BUILD.md` says.
  For the owner to decide: whether a secret already in the vault is asked about when a connector first uses it, and again when
  its code changes. Today it is given without a question. The Rust Arbor asks.
- `MarkdownBlock.tsx` shows the Mac's keys for Act Mode on every system.

## Reading and writing speed

Under the context bar of the opened task header: "Last answer: read 556 t/s, wrote 34 t/s". The numbers are the server's own
(`timings`, as llama.cpp sends them), else measured, then with "about": new prompt tokens until the first piece of the
answer, its tokens after that. An answer under 0.2 seconds or 20 tokens shows none, nor does a chat opened from the
history (`llms/src/providers/speed.ts`).

## Files kept from the agent (.arborignore)

Cline read `.clineignore` until its move to the SDK; in 4.1.30 nothing did. Arbor has it again, under its own name:

- **Rules:** `sdk/packages/core/src/services/workspace/ignore-rules.ts`. The ignore files of the working folder and of the
  folders above it, up to the repository's. Read on each tool call, so a change counts at once. `.clineignore` counts too.
- **Tools:** `extensions/tools/ignore-extension.ts`, a `beforeTool` hook in every session with tools (sub agents and
  the extension's own tools too): `read_files`, `editor`, `apply_patch`, the media tools and `run_commands`. For a command it
  looks at the files given to programs that show, copy or send a file, and at `<` and `>`. Search leaves the files out.
- **The ignore file** itself can be read, not changed, by the agent.
- **Not covered:** programs that open files themselves (`node script.js`, `git show`, `grep -r .`), MCP servers and
  connectors. The readme says so.

## Performance

Measured on made-up data (a store of some 500 sessions), and the load time under VS Code's own Electron.

- **Start** (`apps/vscode/src/start.cjs`, copied to `dist/start.js`, which is `main`): keeps V8's compiled code of
  the bundle beside it and gives it back at the next start: 2.3 s to load before, 0.8 s with it. The first start after
  an install compiles as before and writes the file 15 s later. It falls back to loading `extension.js` the plain
  way; the Arbor log says which (`Bundle loaded: cached`). The bare `onLanguage` activation is gone, so opening a
  file no longer loads Arbor in the middle of VS Code's start; `onStartupFinished` does.
- **Listings** made while a task runs read no conversation: `hydrate: false` with `projectRunning: false` (core reads
  a *running* session's whole transcript even unhydrated). Deleting a task or marking a favourite, too.
- **The transcript** is written whole, blocking, at every step: no longer indented, a third of the time.
- **State posts** for streamed text (`sdk-streaming-state-posts.ts`) wait 4 times as long as the last post took, up to
  0.5 s. The text itself comes by the partial-message stream; every other post is as quick as Cline's.
- **`providers.json`**: the same text isn't validated, hashed and logged again (once per provider in a listing, and
  once per state post).
- Looked at and left: the model catalog that `@cline/llms` builds at load (Cline changes it often), and loading the
  document and browser libraries later (hardly measurable once the compiled code is kept).

### A long chat (`arbor/reviews/long-chat-speed-2026-12-21.md`)

Measured on a made-up chat of some 2,000 messages, by a bench (`long-chat.bench.test.ts`, run with
`ARBOR_BENCH=1`) and in a separate VS Code with a made-up model (`arbor/long-chat/`).

- **State posts carry only what changed** (`src/shared/message-delta.ts`, `subscribeToState.ts`): the first post
  to a page, and any after the chat was replaced, carries the whole chat; every other one only the messages added or
  changed since the last post to that page, and how many the chat holds (`clineMessagesDelta`). 6 MiB a post at 2,000
  messages became some 13 KiB. A page that finds itself short asks for the whole state (`getLatestState`) and takes it
  in its order (`context/state-messages.ts`).
- **The page merges a post in one pass** (`mergeMessages` in `messageReducer.ts`): it copied the whole chat once a
  message, half a second for a post of 2,000.
- **Rows are not drawn again for each streamed piece**: rows read `useRowState()` (`context/row-state.tsx`), the
  state without the chat, which keeps its value while only the chat changes; the two parts that need the chat read it
  themselves (`ChatRowParts.tsx`). Each row's handlers keep one identity, and only the rows that use them get the
  typed text and the newest message (`MessageRenderer.tsx`), so `ChatRow`'s memo holds.
- **The rows' grouping**: a tool message's JSON is parsed once (`isLowStakesTool`), and `combineApiRequests` and
  `combineCommandSequences` are linear (each looked through the rest of the chat for each request).
- **Scrolled up, or just after a jump to the top**, the list draws only rows near the screen; it drew every row below
  it, 11 s of long tasks at 2,300 messages (`MessagesArea.tsx`).
- Not done: a window of the newest messages with older ones fetched on scroll. The page still holds the whole chat;
  see the review for why and what it would take.
- **A chat row measures its height with a ResizeObserver** (`ChatRow.tsx`): `react-use` put an iframe in every row
  for it.

## For the next public release

- The notes name the change of license: up to 4.1.30-3 all of Arbor is under Apache 2.0; from 4.1.3004 Arbor's own files are
  under PolyForm Shield 1.0.0, Cline's stay Apache 2.0. What was released before keeps its license.
- They also say that the data moves: `~/.cline` is copied to `~/.arbor` once, at the first start.

## To check in the next testing round

The build, all type checks, lint and all unit tests passed on 2026-12-23, on Windows, apart from the failures below. What follows
needs a real VS Code or a model; take an entry out once it is checked.

**Known failures of the CLI's tests on Windows,** in code that is Cline's as it was, so not worth chasing: `bin-wrapper`, `kanban`
and `plugin` (they start scripts Windows can't run), `update`, `connectors/base`, `runtime/prompt` and `utils/events` (they expect
`/` in paths), `utils/open` (`xdg-open`), one of `adapters/slack` (deletes a folder still in use). Run the
files one at a time, each with a time limit; `session/session` needs `--hookTimeout=90000`. On a busy PC the tests of SAP
AI Core, `checkpoint-healing` and the abort in `bash.test.ts` run out of time.

- **Packages taken out of the page** (HeroUI, react-use, react-remark, debounce, pretty-bytes, uuid): the chat keeps
  following a growing last row; menus close on a click beside them (MCP servers, rules, auto-approve); code blocks and
  command output are coloured; model descriptions and their "See more"; sizes in the history ("1.34 MB").
- **Undo of a restore:** files and chat, by the button and by the command; an edited message sent with its files
  restored; refused while working and after a commit.
- **Asking and plan mode:** a delete asks with commands approved; plan mode refuses an unmarked MCP tool, an unknown command, `python -c`
  that writes, an edit; the ticks per MCP tool, with a server whose name has a space.
- **Auto and Bypass:** the button beside Plan and Act, also on an empty tab before the first message; the warning in place
  of the auto-approve bar; the ⚠ on the tab and the amber row; a delete, an overwrite, a patch that deletes and an edit
  in `~/.arbor/data` ask in Bypass; plan mode still refuses; an edited message, a restored checkpoint and a sub task keep
  it; a new task and a restart are in Auto; the box's width in a narrow tab.
- **Recycle bin:** `delete_files` on a made-up file and folder, both back from the bin; one on a drive without a bin and
  one larger than the bin's limit (ask); the project's folder (refused); refused in plan mode; its row in the chat; a
  model takes it instead of `rm`.
- **MCP in Auto:** a tool that only reads runs, another asks, *Don't ask again* holds after a reload; one marked destructive
  asks in Bypass; the warning beside the switch and on the MCP page, only while the switch is on; the switch is off after
  the first start of this build, and stays on when the user turns it on again.
- **Connector guides and spec:** the first change gives the guide and the second runs; `connectors_test` on
  *quick-checks* says the spec is met; a `RULES.md` reaches a new session; a real model builds a connector by the spec.
- **Guards:** blocked, steps, a check, and a guard taken out (asks); a real model gives a delete action a guard by itself.
- **Work rules:** the system prompt has them once in act, plan and yolo mode and with an own prompt; a model asked for a
  small change leaves no stray files.
- **Speed:** a llama.cpp server's own numbers, and a measured one.
- **Three more packages replaced** (folder size, waiting for the terminal, reading a token): a chat's size in the
  history, the first command in a new terminal, the OCA sign-in.
- **The renaming:** the example's tasks from an older build still show their browser and session rows.
